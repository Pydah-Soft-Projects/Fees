const mongoose = require('mongoose');

const concessionEntrySchema = new mongoose.Schema({
    feeHeadId:      { type: String, required: true },
    feeHeadCode:    { type: String, default: '' },
    studentYear:    { type: Number, required: true },
    semester:       { type: Number, default: null },
    amount:         { type: Number, required: true },
    concessionType: { type: String, enum: ['CONCESSION', 'REVISED'], default: 'CONCESSION' },
    remarks:        { type: String, default: '' }
}, { _id: false });

const bulkStudentEntrySchema = new mongoose.Schema({
    admissionNumber: { type: String, required: true },
    studentName:     { type: String, required: true },
    pinNo:           { type: String, default: '-' },
    college:         { type: String, default: '' },
    course:          { type: String, default: '' },
    branch:          { type: String, default: '' },
    batch:           { type: String, default: '' },
    category:        { type: String, default: 'Regular' },
    concessions:     [concessionEntrySchema]
}, { _id: false });

const overallConcessionRequestSchema = new mongoose.Schema({
    requestType:     { type: String, enum: ['SINGLE', 'BULK'], default: 'SINGLE' },
    admissionNumber: { type: String, default: '' },
    studentName:     { type: String, default: '' },
    pinNo:           { type: String, default: '-' },
    college:         { type: String, required: true },
    course:          { type: String, required: true },
    branch:          { type: String, default: '' },
    batch:           { type: String, required: true },
    // Student quota code (students.stud_type), e.g. CONV / MANG / SPOT — matches FeeStructure.category
    category:        { type: String, default: 'Regular' },

    // For SINGLE requests: concession entries for one student
    concessions: [concessionEntrySchema],

    // For BULK requests: multiple students and their concession entries in one request
    students: { type: [bulkStudentEntrySchema], default: [] },

    // Top-level request remarks / justification
    remarks: { type: String, default: '' },

    status: {
        type: String,
        enum: ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'],
        default: 'PENDING'
    },

    requestedBy:     { type: String, required: true },   // username
    requestedByName: { type: String, default: '' },       // display name

    approvedBy:      { type: String, default: '' },
    approvedByName:  { type: String, default: '' },

    // Name from ConcessionApprover dropdown (selected at approval time)
    concessionGivenBy: { type: String, default: '' },

    rejectionReason: { type: String, default: '' },
}, {
    timestamps: true
});

// Compound index: one PENDING request per student (allows multiple if prior was resolved)
overallConcessionRequestSchema.index({ admissionNumber: 1, status: 1 });
overallConcessionRequestSchema.index({ 'students.admissionNumber': 1, status: 1 });

module.exports = mongoose.model('OverallConcessionRequest', overallConcessionRequestSchema);
