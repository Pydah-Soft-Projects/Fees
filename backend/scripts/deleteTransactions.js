const path = require('path');
const dotenv = require('dotenv');
const readline = require('readline');

dotenv.config({ path: path.join(__dirname, '../.env') });

const mongoose = require('mongoose');
const connectDB = require('../config/db');
const db = require('../config/sqlDb');
const Transaction = require('../models/Transaction');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const askQuestion = (query) => new Promise((resolve) => rl.question(query, resolve));
const formatInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const pickFromList = async (label, items, { allowAll = false } = {}) => {
  if (items.length === 0) {
    console.log(`No ${label.toLowerCase()} options found.`);
    return { quit: true, value: null };
  }

  if (allowAll) {
    console.log(`  [0] ALL ${label}s`);
  }
  items.forEach((item, idx) => console.log(`  [${idx + 1}] ${item}`));

  const rangeHint = allowAll ? `0-${items.length}` : `1-${items.length}`;
  const ans = await askQuestion(`\nSelect ${label} (${rangeHint}) or [Q to quit]: `);
  const trimmed = ans.trim();
  if (/^q$/i.test(trimmed)) return { quit: true, value: null };

  const idx = parseInt(trimmed, 10);
  if (Number.isNaN(idx) || idx < (allowAll ? 0 : 1) || idx > items.length) {
    console.log('Invalid selection.');
    process.exit(1);
  }

  if (allowAll && idx === 0) {
    return { quit: false, value: null };
  }
  return { quit: false, value: items[idx - 1] };
};

async function cleanupAndExit(code = 0) {
  rl.close();
  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close();
    }
  } catch { /* ignore */ }
  try {
    if (typeof db.end === 'function') {
      await db.end();
    }
  } catch { /* ignore */ }
  process.exit(code);
}

async function main() {
  try {
    console.log('\n===============================================================');
    console.log('   INTERACTIVE TRANSACTION DELETE SCRIPT (BY STUDENT SCOPE)');
    console.log('===============================================================\n');

    await connectDB();
    console.log('✓ Connected to MongoDB');

    // Step 1: Select College
    console.log('\n--- STEP 1: SELECT COLLEGE ---');
    const [collegeRows] = await db.query(
      "SELECT DISTINCT college FROM students WHERE college IS NOT NULL AND TRIM(college) != '' ORDER BY college ASC"
    );
    const colleges = collegeRows.map((r) => r.college);
    const colPick = await pickFromList('College', colleges);
    if (colPick.quit) return cleanupAndExit(0);
    const selectedCollege = colPick.value;
    console.log(`✓ Selected College: ${selectedCollege}`);

    // Step 2: Select Course
    console.log('\n--- STEP 2: SELECT COURSE ---');
    const [courseRows] = await db.query(
      "SELECT DISTINCT course FROM students WHERE college = ? AND course IS NOT NULL AND TRIM(course) != '' ORDER BY course ASC",
      [selectedCollege]
    );
    const courses = courseRows.map((r) => r.course);
    const crsPick = await pickFromList('Course', courses, { allowAll: true });
    if (crsPick.quit) return cleanupAndExit(0);
    const selectedCourse = crsPick.value;
    console.log(`✓ Selected Course: ${selectedCourse || 'ALL Courses'}`);

    // Step 3: Select Batch
    console.log('\n--- STEP 3: SELECT BATCH ---');
    const batchWhere = ['college = ?', "batch IS NOT NULL", "TRIM(batch) != ''"];
    const batchParams = [selectedCollege];
    if (selectedCourse) {
      batchWhere.push('course = ?');
      batchParams.push(selectedCourse);
    }
    const [batchRows] = await db.query(
      `SELECT DISTINCT batch FROM students WHERE ${batchWhere.join(' AND ')} ORDER BY batch DESC`,
      batchParams
    );
    const batches = batchRows.map((r) => String(r.batch));
    const batchPick = await pickFromList('Batch', batches);
    if (batchPick.quit) return cleanupAndExit(0);
    const selectedBatch = batchPick.value;
    console.log(`✓ Selected Batch: ${selectedBatch}`);

    // Step 4: Select Branch
    console.log('\n--- STEP 4: SELECT BRANCH ---');
    const branchWhere = ['college = ?', 'batch = ?', "branch IS NOT NULL", "TRIM(branch) != ''"];
    const branchParams = [selectedCollege, selectedBatch];
    if (selectedCourse) {
      branchWhere.push('course = ?');
      branchParams.push(selectedCourse);
    }
    const [branchRows] = await db.query(
      `SELECT DISTINCT branch FROM students WHERE ${branchWhere.join(' AND ')} ORDER BY branch ASC`,
      branchParams
    );
    const branches = branchRows.map((r) => r.branch);
    const branchPick = await pickFromList('Branch', branches, { allowAll: true });
    if (branchPick.quit) return cleanupAndExit(0);
    const selectedBranch = branchPick.value;
    console.log(`✓ Selected Branch: ${selectedBranch || 'ALL Branches'}`);

    // Step 5: Payment Date Cutoff (on or before)
    console.log('\n--- STEP 5: PAYMENT DATE CUTOFF (ON OR BEFORE) ---');
    const todayStr = new Date().toISOString().slice(0, 10);
    const dateAns = await askQuestion(
      `Enter cutoff date (YYYY-MM-DD, deletes paymentDate <= end of day UTC) [default: ${todayStr}]: `
    );
    const dateStr = dateAns.trim() || todayStr;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      console.log('Invalid date format. Expected YYYY-MM-DD.');
      return cleanupAndExit(1);
    }
    const cutoffDate = new Date(`${dateStr}T23:59:59.999Z`);
    if (Number.isNaN(cutoffDate.getTime())) {
      console.log('Invalid date.');
      return cleanupAndExit(1);
    }
    console.log(`✓ Cutoff paymentDate <= ${cutoffDate.toISOString()}`);

    // Step 6: Transaction Type Filter
    console.log('\n--- STEP 6: TRANSACTION TYPE FILTER ---');
    console.log('  [1] Exclude CREDIT (delete DEBIT / non-CREDIT only) [Recommended]');
    console.log('  [2] Only DEBIT');
    console.log('  [3] ALL transaction types (including CREDIT)');
    const typeAns = await askQuestion('\nSelect option (1-3) [default: 1]: ');
    const typeChoice = typeAns.trim() || '1';
    let txTypeFilter = { $ne: 'CREDIT' };
    let txTypeLabel = 'Exclude CREDIT ($ne: CREDIT)';
    if (typeChoice === '2') {
      txTypeFilter = 'DEBIT';
      txTypeLabel = 'Only DEBIT';
    } else if (typeChoice === '3') {
      txTypeFilter = null;
      txTypeLabel = 'ALL (including CREDIT)';
    } else if (typeChoice !== '1') {
      console.log('Invalid selection.');
      return cleanupAndExit(1);
    }
    console.log(`✓ Transaction Type: ${txTypeLabel}`);

    // Step 7: Fetch Matching Students from SQL
    console.log('\n--- STEP 7: SCANNING STUDENTS & MATCHING TRANSACTIONS ---');
    const studWhere = ['college = ?', 'batch = ?'];
    const studParams = [selectedCollege, selectedBatch];
    if (selectedCourse) {
      studWhere.push('course = ?');
      studParams.push(selectedCourse);
    }
    if (selectedBranch) {
      studWhere.push('branch = ?');
      studParams.push(selectedBranch);
    }

    const [students] = await db.query(
      `SELECT admission_number, pin_no, student_name FROM students WHERE ${studWhere.join(' AND ')} ORDER BY admission_number ASC`,
      studParams
    );

    if (students.length === 0) {
      console.log('No students matched the selected criteria.');
      return cleanupAndExit(0);
    }

    const admissionNumbers = [...new Set(students.map((s) => s.admission_number).filter(Boolean).map((v) => String(v).trim()))];
    const pinNos = [...new Set(students.map((s) => s.pin_no).filter(Boolean).map((v) => String(v).trim()))];
    const allIds = [...new Set([...admissionNumbers, ...pinNos])];

    console.log(`Found ${students.length} student(s) (${admissionNumbers.length} admission_number(s), ${pinNos.length} pin_no(s)).`);

    const studentMatchOr = [
      { studentId: { $in: allIds } },
      { admissionNumber: { $in: admissionNumbers } }
    ];
    if (pinNos.length > 0) {
      studentMatchOr.push({ pinNo: { $in: pinNos } });
    }

    const mongoQuery = {
      paymentDate: { $lte: cutoffDate },
      $or: studentMatchOr
    };
    if (txTypeFilter !== null) {
      mongoQuery.transactionType = txTypeFilter;
    }

    const matchingTxns = await Transaction.find(mongoQuery)
      .select('studentId admissionNumber pinNo studentName course branch amount paymentDate transactionType paymentMode status receiptNumber')
      .sort({ paymentDate: -1 })
      .lean();

    if (txTypeFilter !== null) {
      const creditCount = await Transaction.countDocuments({
        paymentDate: { $lte: cutoffDate },
        $or: studentMatchOr,
        transactionType: 'CREDIT'
      });
      if (creditCount > 0) {
        console.log(`ℹ Preserving ${creditCount} CREDIT transaction(s) for these students.`);
      }
    }

    if (matchingTxns.length === 0) {
      console.log('No matching transactions found to delete.');
      return cleanupAndExit(0);
    }

    const totalAmount = matchingTxns.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
    console.log(`\nMatched ${matchingTxns.length} transaction(s) totaling ${formatInr(totalAmount)}.`);
    console.log('\nSample of matching transactions (up to 15):');
    console.table(
      matchingTxns.slice(0, 15).map((t) => ({
        ID: String(t._id).slice(-6),
        StudentId: t.studentId,
        PinNo: t.pinNo || '',
        Name: (t.studentName || '').slice(0, 22),
        Course: t.course || '',
        Branch: t.branch || '',
        Type: t.transactionType || 'DEBIT',
        Mode: t.paymentMode || '',
        Status: t.status || 'active',
        Amount: formatInr(t.amount),
        Date: t.paymentDate ? new Date(t.paymentDate).toISOString().slice(0, 10) : ''
      }))
    );

    // Step 8: Confirm & Delete
    console.log('\n--- STEP 8: CONFIRM DELETION ---');
    console.log(`College: ${selectedCollege}`);
    console.log(`Course:  ${selectedCourse || 'ALL'}`);
    console.log(`Batch:   ${selectedBatch}`);
    console.log(`Branch:  ${selectedBranch || 'ALL'}`);
    console.log(`Date <=: ${cutoffDate.toISOString()}`);
    console.log(`Type:    ${txTypeLabel}`);
    console.log(`Count:   ${matchingTxns.length} transaction(s) (${formatInr(totalAmount)})`);

    const confirmAns = await askQuestion('\nType DELETE to permanently delete these transactions (anything else cancels): ');
    if (confirmAns.trim() !== 'DELETE') {
      console.log('Cancelled. No transactions were deleted.');
      return cleanupAndExit(0);
    }

    const result = await Transaction.deleteMany(mongoQuery);
    console.log(`\n✓ Deleted ${result.deletedCount} transaction(s).`);
    return cleanupAndExit(0);
  } catch (error) {
    console.error('Error:', error);
    return cleanupAndExit(1);
  }
}

main();
