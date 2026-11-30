/**
 * Sync Concession Requests for Admission-Cancelled Students
 * 
 * Usage:
 *   node backend/sync_cancelled_concessions.js
 * 
 * What it does:
 *   1. Queries MySQL for all students whose student_status contains 'cancel' (e.g. 'Admission Cancelled').
 *   2. Finds any OverallConcessionRequest records for those admission numbers that are not yet marked 'CANCELLED'.
 *   3. Updates their status to 'CANCELLED'.
 *   4. Cleans up any declaration concession transactions for those students.
 *   5. Prints a clear summary report.
 */

require('dotenv').config({ path: __dirname + '/.env' });
const mongoose = require('mongoose');
const db = require('./config/sqlDb');
const OverallConcessionRequest = require('./models/OverallConcessionRequest');
const { cancelAllDeclarationConcessionTransactions } = require('./services/overallConcessionRevisedService');

async function runSync() {
    console.log('----------------------------------------------------');
    console.log('Starting Cancelled Admission Concession Sync...');
    console.log('----------------------------------------------------');

    try {
        await mongoose.connect(process.env.MONGO_URI);
        console.log('✓ Connected to MongoDB');

        // 1. Fetch all cancelled students from MySQL
        const [cancelledRows] = await db.query(
            "SELECT admission_number, student_name, student_status FROM students WHERE LOWER(student_status) LIKE '%cancel%'"
        );
        const cancelledAdms = cancelledRows.map(r => r.admission_number).filter(Boolean);
        console.log(`✓ Found ${cancelledAdms.length} admission-cancelled students in MySQL.`);

        if (cancelledAdms.length === 0) {
            console.log('No admission-cancelled students found.');
            return;
        }

        // 2. Find matching requests in MongoDB that are NOT 'CANCELLED'
        const pendingOrApprovedRequests = await OverallConcessionRequest.find({
            admissionNumber: { $in: cancelledAdms },
            status: { $ne: 'CANCELLED' }
        }).lean();

        console.log(`✓ Found ${pendingOrApprovedRequests.length} concession requests needing update to CANCELLED.`);

        if (pendingOrApprovedRequests.length > 0) {
            const previousStatuses = pendingOrApprovedRequests.reduce((acc, r) => {
                acc[r.status] = (acc[r.status] || 0) + 1;
                return acc;
            }, {});
            console.log('  Breakdown before update:', previousStatuses);

            // Update to CANCELLED
            const updateResult = await OverallConcessionRequest.updateMany(
                { admissionNumber: { $in: cancelledAdms }, status: { $ne: 'CANCELLED' } },
                { $set: { status: 'CANCELLED' } }
            );
            console.log(`✓ Successfully updated ${updateResult.modifiedCount} requests to CANCELLED.`);

            // Clean up any declaration transactions for approved ones
            let cleanedTransactions = 0;
            for (const req of pendingOrApprovedRequests) {
                if (req.status === 'APPROVED' && req.admissionNumber) {
                    try {
                        const txRes = await cancelAllDeclarationConcessionTransactions({ admissionNumber: req.admissionNumber });
                        cleanedTransactions += (txRes?.cancelled || 0);
                    } catch (txErr) {
                        console.error(`  Warning: Failed to cancel transactions for ${req.admissionNumber}:`, txErr.message);
                    }
                }
            }
            if (cleanedTransactions > 0) {
                console.log(`✓ Removed ${cleanedTransactions} lingering concession transactions.`);
            }
        }

        // 3. Current count of CANCELLED requests in MongoDB
        const totalCancelled = await OverallConcessionRequest.countDocuments({ status: 'CANCELLED' });
        console.log('----------------------------------------------------');
        console.log(`Sync Complete! Total CANCELLED concession requests in MongoDB: ${totalCancelled}`);
        console.log('----------------------------------------------------');
    } catch (err) {
        console.error('✗ Sync failed with error:', err);
    } finally {
        await mongoose.disconnect();
        process.exit(0);
    }
}

runSync();
