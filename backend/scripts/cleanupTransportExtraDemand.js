require('dotenv').config();
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const applyMode = args.includes('--apply');

const run = async () => {
  try {
    const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) {
      throw new Error('MONGO_URI / MONGODB_URI is not set in .env');
    }

    await mongoose.connect(uri);
    const db = mongoose.connection.db;

    const trnHeads = await db
      .collection('feeheads')
      .find({ code: { $in: ['TRN01', 'TRN'] } })
      .toArray();
    const trnIds = trnHeads.map((h) => h._id);

    if (trnIds.length === 0) {
      console.log('No Transport fee heads (TRN01/TRN) found.');
      return;
    }

    const filter = {
      feeHead: { $in: trnIds },
      transactionType: 'DEBIT',
      remarks: 'Extra Demand as per declaration',
      status: { $ne: 'cancelled' },
      amount: { $gt: 0 },
    };

    const txns = await db
      .collection('transactions')
      .find(filter)
      .project({
        studentId: 1,
        studentName: 1,
        studentYear: 1,
        amount: 1,
        receiptNumber: 1,
        createdAt: 1,
      })
      .toArray();

    console.log('============================================================');
    console.log(`Mode: ${applyMode ? 'APPLY (DELETING EXTRA DEMAND TXNS)' : 'DRY-RUN (NO WRITES)'}`);
    console.log(`Transport Fee Heads: ${trnHeads.map((h) => h.code).join(', ')}`);
    console.log(`Affected Extra Demand Transactions: ${txns.length}`);
    console.log('============================================================');

    if (txns.length > 0) {
      console.table(
        txns.map((t) => ({
          _id: String(t._id),
          studentId: t.studentId,
          studentName: t.studentName,
          studentYear: t.studentYear,
          amount: t.amount,
          receiptNumber: t.receiptNumber,
        }))
      );
    }

    if (applyMode && txns.length > 0) {
      const result = await db.collection('transactions').deleteMany({
        _id: { $in: txns.map((t) => t._id) },
      });
      console.log(`✅ Deleted ${result.deletedCount} Transport Extra Demand transaction(s).`);
    } else if (!applyMode) {
      console.log('ℹ️ Dry-run complete. Re-run with --apply to delete these transactions.');
    }
  } catch (err) {
    console.error('❌ Error in cleanupTransportExtraDemand:', err);
    process.exitCode = 1;
  } finally {
    await mongoose.connection.close().catch(() => {});
  }
};

run();
