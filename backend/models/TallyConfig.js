const mongoose = require('mongoose');

const tallyConfigSchema = mongoose.Schema({
  key: {
    type: String,
    default: 'default',
    unique: true,
  },
  companyName: {
    type: String,
    default: 'Pydah Educational Academy',
    trim: true,
  },
  tallyUrl: {
    type: String,
    default: 'http://localhost:9000',
    trim: true,
  },
  voucherType: {
    type: String,
    default: 'Receipt',
    trim: true,
  },
  postingMode: {
    type: String,
    enum: ['consolidated', 'receipt_wise'],
    default: 'consolidated',
  },
  defaultCashLedger: {
    type: String,
    default: 'Cash',
    trim: true,
  },
  defaultBankLedger: {
    type: String,
    default: 'Bank Account',
    trim: true,
  },
  paymentModeLedgers: {
    type: Map,
    of: String,
    default: {
      Cash: 'Cash',
      UPI: 'Bank Account',
      Bank: 'Bank Account',
      Cheque: 'Bank Account',
      DD: 'Bank Account',
      Card: 'Bank Account',
      'Net Banking': 'Bank Account',
      'Payment Gateway': 'Bank Account',
    },
  },
  paymentConfigLedgers: [{
    paymentConfigId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PaymentConfig',
    },
    accountName: String,
    tallyLedgerName: String,
  }],
  feeHeadLedgers: [{
    feeHeadId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FeeHead',
    },
    feeHeadName: String,
    tallyLedgerName: String,
  }],
  autoIncludeNarration: {
    type: Boolean,
    default: true,
  },
  splitByFeeHead: {
    type: Boolean,
    default: true,
  },
  collegeMappings: [{
    college: {
      type: String,
      required: true,
      trim: true,
    },
    tallyCompany: {
      type: String,
      default: '',
      trim: true,
    },
    cashLedger: {
      type: String,
      default: 'Cash',
      trim: true,
    },
    incomeLedger: {
      type: String,
      default: 'Fee Collection',
      trim: true,
    },
  }],
  updatedBy: {
    type: String,
  },
}, {
  timestamps: true,
});

module.exports = mongoose.model('TallyConfig', tallyConfigSchema);
