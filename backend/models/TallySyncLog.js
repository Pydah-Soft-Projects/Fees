const mongoose = require('mongoose');

const tallySyncLogSchema = mongoose.Schema({
  startDate: {
    type: String,
    required: true,
  },
  endDate: {
    type: String,
    required: true,
  },
  college: {
    type: String,
    default: 'All',
  },
  tallyCompany: {
    type: String,
  },
  postingMode: {
    type: String,
    enum: ['consolidated', 'receipt_wise'],
    default: 'consolidated',
  },
  method: {
    type: String,
    enum: ['xml_download', 'direct_push'],
    required: true,
  },
  voucherCount: {
    type: Number,
    default: 0,
  },
  transactionCount: {
    type: Number,
    default: 0,
  },
  totalAmount: {
    type: Number,
    default: 0,
  },
  status: {
    type: String,
    enum: ['exported', 'pushed', 'failed'],
    required: true,
  },
  message: {
    type: String,
  },
  createdBy: {
    type: String,
  },
  createdByName: {
    type: String,
  },
}, {
  timestamps: true,
});

tallySyncLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('TallySyncLog', tallySyncLogSchema);
