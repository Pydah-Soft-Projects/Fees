const LateFeeConfig = require('../models/LateFeeConfig');
const FeeStructure = require('../models/FeeStructure');
const StudentFee = require('../models/StudentFee');
const Transaction = require('../models/Transaction');
const db = require('../config/sqlDb');
const collegeScope = require('../utils/collegeScope');
const courseScope = require('../utils/courseScope');
const DefaultLateFeeConfig = require('../models/DefaultLateFeeConfig');
const ServiceLateFeeConfig = require('../models/ServiceLateFeeConfig');
const {
  isDeclarationConcessionTxn,
  allocateTermBalances,
  isUnderpaidThroughTerm,
  resolveEffectiveTerms
} = require('../utils/termConcessionAllocation');

const formatLateFeeDate = (d) => {
  if (!d) return '';
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  const dd = String(dt.getDate()).padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mon = months[dt.getMonth()];
  const yyyy = dt.getFullYear();
  return `${dd}-${mon}-${yyyy}`;
};

const extractAppliedDateLabel = (remarks) => {
  const m = String(remarks || '').match(/\|\s*Applied:\s*([0-9]{2}-[A-Za-z]{3}-[0-9]{4})/i);
  return m ? m[1] : '';
};

const stripLateFeeDateSuffix = (remarks) =>
  String(remarks || '').replace(/\s*\|\s*Due:.*$/i, '').trim();

const buildLateFeeRemarks = (base, dueDate, options = {}) => {
  const {
    appliedDate = new Date(),
    existingRemarks = ''
  } = options;
  const dueStr = formatLateFeeDate(dueDate);
  const appliedStr = extractAppliedDateLabel(existingRemarks) || formatLateFeeDate(appliedDate);
  let out = stripLateFeeDateSuffix(base);
  if (dueStr) out += ` | Due: ${dueStr}`;
  if (appliedStr) out += ` | Applied: ${appliedStr}`;
  return out;
};

/**
 * Build term allocation for one student + fee structure (paid + declaration even + application waterfall).
 */
const parseLateFeeDueDate = (remarks) => {
  if (!remarks) return null;
  const match = String(remarks).match(/\|\s*Due:\s*([^|\n\r]+)/i);
  if (!match) return null;
  const dateStr = match[1].trim();

  // Pattern 1: DD-Mon-YYYY (e.g. 10-Aug-2026)
  const monMatch = dateStr.match(/^(\d{1,2})-([A-Za-z]{3,9})-(\d{4})$/);
  if (monMatch) {
    const day = parseInt(monMatch[1], 10);
    const monStr = monMatch[2].toLowerCase().slice(0, 3);
    const year = parseInt(monMatch[3], 10);
    const months = {
      jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
      jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
    };
    if (months[monStr] !== undefined) {
      const d = new Date(year, months[monStr], day, 23, 59, 59, 999);
      if (!isNaN(d.getTime())) return d;
    }
  }

  // Pattern 2: YYYY-MM-DD
  const isoMatch = dateStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const d = new Date(parseInt(isoMatch[1], 10), parseInt(isoMatch[2], 10) - 1, parseInt(isoMatch[3], 10), 23, 59, 59, 999);
    if (!isNaN(d.getTime())) return d;
  }

  // Pattern 3: DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = dateStr.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    const d = new Date(parseInt(dmyMatch[3], 10), parseInt(dmyMatch[2], 10) - 1, parseInt(dmyMatch[1], 10), 23, 59, 59, 999);
    if (!isNaN(d.getTime())) return d;
  }

  const fallback = new Date(dateStr);
  if (!isNaN(fallback.getTime())) {
    fallback.setHours(23, 59, 59, 999);
    return fallback;
  }

  return null;
};

/**
 * Build term allocation for one student + fee structure (paid + declaration even + application waterfall).
 * Supports optional cutoffDate (end of due date) to evaluate whether payments were made on or before due date.
 */
const buildStudentTermAllocation = async (studentId, struct, cutoffDate = null) => {
  const feeHeadId = struct.feeHead?._id || struct.feeHead;
  const yearQuery = { $in: [Number(struct.studentYear), String(struct.studentYear)] };
  const txnFilter = {
    studentId,
    feeHead: feeHeadId,
    studentYear: yearQuery,
    status: { $nin: ['cancelled', 'transferred'] }
  };
  // Match semester loosely — null demand vs "1" txns still apply to this year head
  if (struct.semester !== null && struct.semester !== undefined && struct.semester !== '') {
    txnFilter.$or = [
      { semester: String(struct.semester) },
      { semester: Number(struct.semester) },
      { semester: null },
      { semester: '' },
      { semester: { $exists: false } }
    ];
  }

  let txns = await Transaction.find(txnFilter).lean();

  if (cutoffDate) {
    const cutoffTime = cutoffDate instanceof Date ? cutoffDate.getTime() : new Date(cutoffDate).getTime();
    if (!isNaN(cutoffTime)) {
      txns = txns.filter((t) => {
        // Concession declaration transactions for that year apply regardless of transaction date
        if (isDeclarationConcessionTxn(t)) {
          return true;
        }
        const pDate = t.paymentDate || t.createdAt;
        if (!pDate) return false;
        const tTime = new Date(pDate).getTime();
        return !isNaN(tTime) && tTime <= cutoffTime;
      });
    }
  }

  let paidAmount = 0;
  let declarationConcession = 0;
  let applicationConcession = 0;
  txns.forEach((t) => {
    const amt = Number(t.amount) || 0;
    if (t.transactionType === 'DEBIT') paidAmount += amt;
    else if (t.transactionType === 'CREDIT') {
      if (isDeclarationConcessionTxn(t)) declarationConcession += amt;
      else applicationConcession += amt;
    }
  });

  // Prefer live StudentFee demand; fall back to structure term amounts
  const demandFilter = {
    studentId,
    feeHead: feeHeadId,
    studentYear: yearQuery
  };
  const demands = await StudentFee.find(demandFilter).lean();
  const demandTotal = demands.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
  const structureTotal = (struct.terms || []).reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const totalAmount = demandTotal > 0 ? demandTotal : (Number(struct.amount) || structureTotal);
  // Non-divided structures → single Term 1
  const terms = resolveEffectiveTerms(struct.terms, totalAmount);

  return allocateTermBalances({
    totalAmount,
    terms,
    paidAmount,
    declarationConcession,
    applicationConcession
  });
};

// @desc    Get all Late Fee Configurations
// @route   GET /api/late-fees/config
const getConfigs = async (req, res) => {
  try {
    const collegeResult = await collegeScope.resolveCollegeScope({ user: req.user });
    if (!collegeResult.allowed) return res.json([]);

    const courseResult = await courseScope.resolveCourseScope({
      user: req.user,
      collegeIds: collegeResult.collegeIds
    });
    if (!courseResult.allowed) return res.json([]);

    const filter = {};
    if (collegeResult.collegeNames.length > 0) filter.college = { $in: collegeResult.collegeNames };
    if (courseResult.courseNames.length > 0) filter.course = { $in: courseResult.courseNames };

    const configs = await LateFeeConfig.find(filter).populate('feeHead', 'name code');
    res.json(configs);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching late fee configurations', error: error.message });
  }
};

// @desc    Create/Update Late Fee Configuration
// @route   POST /api/late-fees/config
const saveConfig = async (req, res) => {
  try {
    const { _id, college, course, branch, batch, studentYear, semester, categories, feeHead, termMappings, penaltyType, penaltyValue } = req.body;

    if (!college || !course || !batch || !studentYear || !feeHead || !termMappings || termMappings.length === 0) {
      return res.status(400).json({ message: 'Missing required fields' });
    }

    const collegeResult = await collegeScope.resolveCollegeScope({ user: req.user, college });
    const courseResult = collegeResult.allowed
      ? await courseScope.resolveCourseScope({ user: req.user, course, collegeIds: collegeResult.collegeIds })
      : { allowed: false };
    if (!collegeResult.allowed || !courseResult.allowed) {
      return res.status(403).json({ message: 'You do not have permission for this college or course' });
    }

    if (_id) {
      const updated = await LateFeeConfig.findByIdAndUpdate(_id, {
        college, course, branch, batch, studentYear, semester, categories, feeHead, termMappings, penaltyType, penaltyValue
      }, { new: true });
      return res.json(updated);
    } else {
      const created = await LateFeeConfig.create({
        college, course, branch, batch, studentYear, semester, categories, feeHead, termMappings, penaltyType, penaltyValue
      });
      return res.status(201).json(created);
    }
  } catch (error) {
    res.status(500).json({ message: 'Error saving configuration', error: error.message });
  }
};

// @desc    Delete Late Fee Configuration
// @route   DELETE /api/late-fees/config/:id
const deleteConfig = async (req, res) => {
  try {
    const existing = await LateFeeConfig.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Configuration not found' });

    const collegeResult = await collegeScope.resolveCollegeScope({ user: req.user, college: existing.college });
    const courseResult = collegeResult.allowed
      ? await courseScope.resolveCourseScope({ user: req.user, course: existing.course, collegeIds: collegeResult.collegeIds })
      : { allowed: false };
    if (!collegeResult.allowed || !courseResult.allowed) {
      return res.status(403).json({ message: 'You do not have permission for this college or course' });
    }

    await LateFeeConfig.findByIdAndDelete(req.params.id);
    res.json({ message: 'Configuration removed' });
  } catch (error) {
    res.status(500).json({ message: 'Error removing configuration' });
  }
};

// @desc    Get all Default Late Fee Configurations
// @route   GET /api/late-fees/default-config
const getDefaultConfigs = async (req, res) => {
  try {
    const configs = await DefaultLateFeeConfig.find()
      .populate('lateFeeHead', 'name code');
    res.json(configs);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching default late fee configurations', error: error.message });
  }
};

// @desc    Create/Update Default Late Fee Configuration
// @route   POST /api/late-fees/default-config
const saveDefaultConfig = async (req, res) => {
  try {
    const { _id, termsCount, lateFeeHead, terms, isActive } = req.body;

    if (!termsCount || !lateFeeHead || !terms || terms.length === 0) {
      return res.status(400).json({ message: 'Missing required fields' });
    }

    const payload = {
      termsCount,
      lateFeeHead,
      terms,
      isActive: isActive !== false
    };

    if (_id) {
      const updated = await DefaultLateFeeConfig.findByIdAndUpdate(_id, payload, { new: true });
      return res.json(updated);
    } else {
      const created = await DefaultLateFeeConfig.create(payload);
      return res.status(201).json(created);
    }
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'A default late fee configuration already exists for this terms count.' });
    }
    res.status(500).json({ message: 'Error saving default configuration', error: error.message });
  }
};

// @desc    Delete Default Late Fee Configuration
// @route   DELETE /api/late-fees/default-config/:id
const deleteDefaultConfig = async (req, res) => {
  try {
    await DefaultLateFeeConfig.findByIdAndDelete(req.params.id);
    res.json({ message: 'Default configuration removed' });
  } catch (error) {
    res.status(500).json({ message: 'Error removing default configuration', error: error.message });
  }
};

// @desc    Process Late Fees for all active configurations (Custom structures or Default configurations fallback)
// @route   POST /api/late-fees/process
const processLateFees = async (req, res) => {
  const fs = require('fs');
  const path = require('path');
  const logFilePath = path.join(__dirname, '../logs/sync_debug.log');
  let logData = '';
  const log = (msg) => {
    console.log(msg);
    logData += msg + '\n';
  };

  try {
    // Optional: sync a single structure (manual trigger from UI)
    const structureId = req?.body?.structureId || req?.query?.structureId || null;
    log(`[DEBUG] Starting processLateFees for structureId: ${structureId}`);

    // Load active default configurations
    const defaultConfigs = await DefaultLateFeeConfig.find({ isActive: true })
      .populate('lateFeeHead');

    const queryFilter = {};
    if (structureId) {
      queryFilter._id = structureId;
    }

    let structures = await FeeStructure.find(queryFilter)
      .populate('feeHead')
      .populate('lateFeeHead');
    log(`[DEBUG] Initial structures count: ${structures.length}`);

    // If a single structure is queried, and it is group-wise, load all structures in that group
    if (structureId && structures.length > 0 && structures[0].isGroupWiseLateFee) {
      const target = structures[0];
      log(`[DEBUG] Structure is group-wise. Loading full group context for structure: ${target._id}`);
      structures = await FeeStructure.find({
        college: target.college,
        course: target.course,
        branch: target.branch,
        batch: target.batch,
        category: target.category,
        studentYear: target.studentYear,
        semester: target.semester || null,
        isGroupWiseLateFee: true
      }).populate('feeHead').populate('lateFeeHead');
      log(`[DEBUG] Full group structures loaded: ${structures.length}`);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const results = [];
    let skipped = 0;

    // Group structures by context key if they are group-wise late fees
    const groups = [];
    const groupWiseMap = {};

    for (const struct of structures) {
      if (struct.isGroupWiseLateFee) {
        const batchKey = String(struct.batch || '').split('-')[0].trim();
        const contextKey = `${struct.college}|${struct.course}|${struct.branch}|${batchKey}|${struct.category}|${struct.studentYear}|${struct.semester || 'null'}`;
        if (!groupWiseMap[contextKey]) {
          groupWiseMap[contextKey] = [];
          groups.push({
            isGroupWise: true,
            structures: groupWiseMap[contextKey]
          });
        }
        groupWiseMap[contextKey].push(struct);
      } else {
        groups.push({
          isGroupWise: false,
          structures: [struct]
        });
      }
    }

    for (const groupObj of groups) {
      const { isGroupWise, structures: groupStructs } = groupObj;
      if (groupStructs.length === 0) continue;

      const firstStruct = groupStructs[0];

      // Late fee is ONLY applicable if at least one structure in the group has terms with lateFeeAmount > 0
      const hasLateFee = groupStructs.some(struct => 
        Array.isArray(struct.terms) && struct.terms.some(t => Number(t.lateFeeAmount) > 0)
      );

      if (!hasLateFee) {
        skipped += groupStructs.length;
        continue;
      }

      // Find matching default configuration for timing rules
      // Non-divided structures are treated as Term 1 (termsCount = 1)
      const effectiveTerms = resolveEffectiveTerms(firstStruct.terms, firstStruct.amount || 0);
      const structTermsCount = effectiveTerms.length || 1;
      const config = defaultConfigs.find(c => Number(c.termsCount) === Number(structTermsCount));

      // Resolve demand head from the first structure, or fall back to default config's lateFeeHead
      const demandHead = firstStruct.lateFeeHead || (config ? config.lateFeeHead : null);
      if (!demandHead) {
        console.warn(`Skipping group: no lateFeeHead configured on first structure or default config`);
        skipped += groupStructs.length;
        continue;
      }

      // Map timing parameters from default config onto structure terms (using firstStruct as reference)
      const activeTerms = effectiveTerms.map(st => {
        // Only terms where lateFeeAmount > 0 are processed for penalties
        if (Number(st.lateFeeAmount) <= 0) {
          return {
            termNumber: st.termNumber,
            amount: st.amount,
            lateFeeAmount: 0
          };
        }

        const dt = config ? config.terms.find(t => t.termNumber === st.termNumber) : null;
        return {
          termNumber: st.termNumber,
          amount: st.amount,
          lateFeeAmount: st.lateFeeAmount, // penalty amount ALWAYS comes from the structure term!
          dueDateMode: st.dueDateMode || (dt ? dt.dueDateMode : 'offset'),
          referenceSemester: st.referenceSemester || (dt ? dt.referenceSemester : null),
          dueOffsetDays: (st.dueOffsetDays !== undefined && st.dueOffsetDays !== 0) ? st.dueOffsetDays : (dt ? dt.dueOffsetDays : 0),
          fixedDueDate: st.fixedDueDate || (dt ? dt.fixedDueDate : null),
          dueDescription: st.dueDescription || (dt ? dt.dueDescription : '')
        };
      });

      // semesters.batch stores admission year ("2023"); structure batch may be "2023" or "2023-2027"
      const batchKey = String(firstStruct.batch || '').split('-')[0].trim();
      if (!batchKey) continue;

      // Match by course + batch + year_of_study (and college when present on the semester row)
      const query = `
        SELECT s.year_of_study, s.semester_number, s.start_date, s.end_date, s.batch, cl.name as college_name
        FROM semesters s
        JOIN courses c ON s.course_id = c.id
        JOIN colleges cl ON s.college_id = cl.id
        WHERE c.name = ?
          AND s.batch = ?
          AND s.year_of_study = ?
          AND cl.name = ?
          AND s.college_id IS NOT NULL
      `;
      const [semesters] = await db.query(query, [
        firstStruct.course,
        batchKey,
        firstStruct.studentYear,
        firstStruct.college
      ]);

      for (const term of activeTerms) {
        if (!term.lateFeeAmount || term.lateFeeAmount <= 0) continue;

        let dueDate = null;
        const mode = term.dueDateMode === 'fixed' ? 'fixed' : 'offset';

        if (mode === 'fixed') {
          if (!term.fixedDueDate) continue;
          const raw = term.fixedDueDate instanceof Date
            ? term.fixedDueDate.toISOString().slice(0, 10)
            : String(term.fixedDueDate).slice(0, 10);
          const parts = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
          if (!parts) continue;
          dueDate = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
          dueDate.setHours(0, 0, 0, 0);
        } else {
          // Semester start + offset days
          const targetSem = term.referenceSemester || firstStruct.semester || 1;
          const semMatch = semesters.find(s =>
            Number(s.semester_number) === Number(targetSem) &&
            s.start_date
          );
          if (!semMatch) continue;

          const eventDateStr = semMatch.start_date;
          if (!eventDateStr) continue;

          const raw = String(eventDateStr).slice(0, 10);
          const parts = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
          if (parts) {
            dueDate = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
          } else {
            dueDate = new Date(eventDateStr);
          }
          dueDate.setDate(dueDate.getDate() + (term.dueOffsetDays || 0));
          dueDate.setHours(0, 0, 0, 0);
        }

        if (!dueDate || Number.isNaN(dueDate.getTime())) continue;

        // Fetch Students matching the context
        log(`[DEBUG] Querying students for term ${term.termNumber} with params: college="${firstStruct.college}", course="${firstStruct.course}", branch="${firstStruct.branch}", batch="${firstStruct.batch}", current_year=${firstStruct.studentYear}, category="${firstStruct.category}"`);
        const studentQuery = `
          SELECT id, admission_number, student_name, college, course, branch, batch, stud_type, is_scholar_applicable
          FROM students
          WHERE college = ? AND course = ? AND branch = ? AND batch = ? 
          AND current_year = ?
          AND stud_type = ?
          AND LOWER(student_status) = 'regular'
        `;
        const [students] = await db.query(studentQuery, [
          firstStruct.college, firstStruct.course, firstStruct.branch, firstStruct.batch, 
          firstStruct.studentYear, firstStruct.category
        ]);
        log(`[DEBUG] Found ${students.length} students matching batch/category query`);

        // Load scholarship eligibility for these students
        const studentIds = students.map(s => s.id);
        const [scholarships] = studentIds.length > 0 ? await db.query(`
          SELECT student_id, student_year, student_semester, eligible 
          FROM student_scholarship 
          WHERE student_id IN (?)
        `, [studentIds]) : [[]];

        // Map to quickly check if a student is eligible with previous year fallback
        const scholarshipMap = {};
        (scholarships || []).forEach(row => {
          const sId = row.student_id;
          if (!scholarshipMap[sId]) {
            scholarshipMap[sId] = [];
          }
          scholarshipMap[sId].push({
            year: Number(row.student_year),
            semester: row.student_semester ? Number(row.student_semester) : null,
            eligible: String(row.eligible).toLowerCase() === 'eligible'
          });
        });

        const isScholarshipEligible = (student, targetSem) => {
          const studentId = student.id;
          const records = scholarshipMap[studentId] || [];
          const targetYear = Number(firstStruct.studentYear);
          const currentYearRecords = records.filter(r => r.year === targetYear);

          if (currentYearRecords.length > 0) {
            // Student has scholarship status for the current year
            if (targetSem) {
              const semMatch = currentYearRecords.find(r => r.semester === Number(targetSem));
              if (semMatch) {
                return semMatch.eligible;
              }
              // Fallback to yearly record in the current year
              const yearlyMatch = currentYearRecords.find(r => r.semester === null);
              if (yearlyMatch) {
                return yearlyMatch.eligible;
              }
              return false;
            } else {
              // Yearly lookup: eligible if any record in current year is eligible
              return currentYearRecords.some(r => r.eligible);
            }
          } else {
            // No scholarship status for the current year. Check previous year's last semester (sem 2)
            const prevYear = targetYear - 1;
            if (prevYear > 0) {
              const prevYearMatch = records.find(r => r.year === prevYear && r.semester === 2);
              if (prevYearMatch) {
                return prevYearMatch.eligible;
              }
              // Fallback to yearly record of previous year if no sem 2 record
              const prevYearYearlyMatch = records.find(r => r.year === prevYear && r.semester === null);
              if (prevYearYearlyMatch) {
                return prevYearYearlyMatch.eligible;
              }
            }
            // Check student table flag fallback
            return !!student.is_scholar_applicable;
          }
        };

        const getTermSemester = (tObj, parentStruct, totalTerms = 2) => {
          if (parentStruct.semester) {
            return parentStruct.semester;
          }
          const tNum = Number(tObj.termNumber);
          if (totalTerms <= 2) {
            if (tNum === 1) return 1;
            if (tNum === 2) return 2;
          } else {
            // For 3 terms: Term 1 & 2 belong to Semester 1, Term 3 belongs to Semester 2
            if (tNum === 1 || tNum === 2) return 1;
            if (tNum === 3) return 2;
          }
          return tObj.referenceSemester || 1;
        };

        // Check target student directly
        const [direct] = await db.query(`
          SELECT admission_number, student_name, college, course, branch, batch, stud_type, student_status, current_year
          FROM students
          WHERE admission_number = ?
        `, ['20260933']);
        log(`[DEBUG] Direct target student check: ${JSON.stringify(direct)}`);

        for (const student of students) {
          try {
          let isUnderpaid = false;
          let remarks = '';

          let remarksBase = '';
          if (isGroupWise) {
            let anyUnderpaid = false;
            for (const struct of groupStructs) {
              const targetSem = getTermSemester(term, struct, activeTerms.length);
              if (struct.isScholarshipApplicable && isScholarshipEligible(student, targetSem)) {
                log(`[SCHOLARSHIP] Skipping underpayment check for group structure ${struct.feeHead?.name || 'Group Head'} (Year ${struct.studentYear}, Sem ${targetSem || 'Yearly'}, Term ${term.termNumber}) for student ${student.admission_number} due to scholarship eligibility`);
                continue;
              }
              const allocation = await buildStudentTermAllocation(student.admission_number, struct, dueDate);
              if (isUnderpaidThroughTerm(allocation, term.termNumber)) {
                anyUnderpaid = true;
                break;
              }
            }
            isUnderpaid = anyUnderpaid;
            const headNames = groupStructs.map(s => s.feeHead.name).join(', ');
            remarksBase = `Group Late Fee (${headNames}) - ${term.dueDescription || `Term ${term.termNumber}`} - ₹${term.lateFeeAmount}`;
          } else {
            let skipDueToCheck = false;
            const targetSem = getTermSemester(term, firstStruct, activeTerms.length);
            if (firstStruct.isScholarshipApplicable && isScholarshipEligible(student, targetSem)) {
              log(`[SCHOLARSHIP] Skipping underpayment check for structure ${firstStruct.feeHead?.name || 'Head'} (Year ${firstStruct.studentYear}, Sem ${targetSem || 'Yearly'}, Term ${term.termNumber}) for student ${student.admission_number} due to scholarship eligibility`);
              skipDueToCheck = true;
            }

            if (skipDueToCheck) {
              isUnderpaid = false;
            } else {
              const allocation = await buildStudentTermAllocation(student.admission_number, firstStruct, dueDate);
              isUnderpaid = isUnderpaidThroughTerm(allocation, term.termNumber);
            }
            remarksBase = `${firstStruct.feeHead.name} - ${term.dueDescription || `Term ${term.termNumber}`} - ₹${term.lateFeeAmount}`;
          }
          remarks = buildLateFeeRemarks(remarksBase, dueDate);

          // Fetch all existing late fee records for this student, term, year, sem under the demand head
          const existingLateFees = await StudentFee.find({
            studentId: student.admission_number,
            feeHead: demandHead._id,
            studentYear: firstStruct.studentYear,
            semester: firstStruct.semester,
            termNumber: term.termNumber
          });

          // Identify matching late fee for the current configuration
          const matchingLateFee = existingLateFees.find(item => {
            if (item.structureId && String(item.structureId) === String(firstStruct._id)) return true;
            const base = stripLateFeeDateSuffix(item.remarks);
            return item.remarks === remarks || base === remarksBase;
          });

          const isOverdue = dueDate && (today > dueDate);

          if (student.admission_number === '20260933') {
            log(`[DEBUG] Student 20260933 target comparison check:`);
            log(`  - isOverdue: ${isOverdue} (today: ${today.toISOString().slice(0, 10)}, dueDate: ${dueDate ? dueDate.toISOString().slice(0, 10) : 'null'})`);
            log(`  - isUnderpaid: ${isUnderpaid} (remarks: "${remarks}")`);
            log(`  - existing late fees count for term ${term.termNumber}: ${existingLateFees.length}`);
            if (existingLateFees.length > 0) {
              log(`  - existing late fees details: ${JSON.stringify(existingLateFees.map(f => ({ id: f._id, amount: f.amount, remarks: f.remarks, structureId: f.structureId })))}`);
            }
          }

          if (isOverdue && isUnderpaid) {
            // Overdue and underpaid: Ensure matching exists, delete obsolete
            if (!matchingLateFee) {
              await StudentFee.create({
                studentId: student.admission_number,
                studentName: student.student_name,
                feeHead: demandHead._id,
                structureId: firstStruct._id,
                termNumber: term.termNumber,
                college: student.college,
                course: student.course,
                branch: student.branch,
                academicYear: student.batch,
                studentYear: firstStruct.studentYear,
                semester: firstStruct.semester,
                amount: term.lateFeeAmount,
                remarks: remarks,
                stud_type: student.stud_type
              });
              results.push({ student: student.admission_number, status: 'Generated', amount: term.lateFeeAmount });
            } else {
              // Sync matching late fee details if unpaid
              const lateFeePaidTxns = await Transaction.find({
                studentId: student.admission_number,
                feeHead: demandHead._id,
                studentYear: firstStruct.studentYear,
                semester: firstStruct.semester,
                status: { $nin: ['cancelled', 'transferred'] }
              });
              const lateFeePaid = lateFeePaidTxns.reduce((sum, t) => sum + t.amount, 0);

              if (lateFeePaid === 0) {
                let updated = false;
                const syncedRemarks = buildLateFeeRemarks(remarksBase, dueDate, {
                  appliedDate: matchingLateFee.createdAt || new Date(),
                  existingRemarks: matchingLateFee.remarks
                });
                if (matchingLateFee.remarks !== syncedRemarks) {
                  matchingLateFee.remarks = syncedRemarks;
                  updated = true;
                }
                if (matchingLateFee.amount !== term.lateFeeAmount) {
                  matchingLateFee.amount = term.lateFeeAmount;
                  updated = true;
                }
                if (updated) {
                  await matchingLateFee.save();
                  results.push({ student: student.admission_number, status: 'Updated Details/Amount', amount: term.lateFeeAmount });
                }
              }
            }

            // Remove any obsolete (non-matching) unpaid late fee records for this term
            const obsoleteFees = existingLateFees.filter(item => 
              !matchingLateFee || String(item._id) !== String(matchingLateFee._id)
            );
            for (const obsolete of obsoleteFees) {
              const lateFeePaidTxns = await Transaction.find({
                studentId: student.admission_number,
                feeHead: demandHead._id,
                studentYear: firstStruct.studentYear,
                semester: firstStruct.semester,
                status: { $nin: ['cancelled', 'transferred'] }
              });
              const lateFeePaid = lateFeePaidTxns.reduce((sum, t) => sum + t.amount, 0);

              if (lateFeePaid === 0) {
                await StudentFee.findByIdAndDelete(obsolete._id);
                results.push({ student: student.admission_number, status: 'Removed Obsolete Late Fee', amount: obsolete.amount });
              }
            }

          } else {
            // Not overdue, fully paid, or scholarship-exempt: remove unpaid late fee records for this term
            const lateFeePaidTxns = await Transaction.find({
              studentId: student.admission_number,
              feeHead: demandHead._id,
              studentYear: firstStruct.studentYear,
              semester: firstStruct.semester,
              status: { $nin: ['cancelled', 'transferred'] }
            });
            const lateFeePaid = lateFeePaidTxns.reduce((sum, t) => sum + t.amount, 0);
            const totalExistingAmount = existingLateFees
              .filter(f => f.isActive !== false)
              .reduce((sum, f) => sum + (Number(f.amount) || 0), 0);
            let remainingUnpaid = Math.max(0, totalExistingAmount - lateFeePaid);

            for (const item of existingLateFees) {
              if (item.isActive === false) continue;
              const itemAmt = Number(item.amount) || 0;
              const isCurrentStructItem =
                matchingLateFee && String(item._id) === String(matchingLateFee._id);

              if (lateFeePaid === 0 || (isCurrentStructItem && remainingUnpaid >= itemAmt)) {
                await StudentFee.findByIdAndDelete(item._id);
                remainingUnpaid = Math.max(0, remainingUnpaid - itemAmt);
                results.push({ student: student.admission_number, status: 'Removed (Date/Payment Mismatch)', amount: item.amount });
              }
            }
          }
          } catch (studentErr) {
            log(`[ERROR] Late fee failed for student ${student?.admission_number}: ${studentErr?.message || studentErr}`);
            console.error(`[processLateFees] Student ${student?.admission_number} error (continuing):`, studentErr?.message || studentErr);
          }
        }
      }
    }

    if (res) {
      try {
        fs.writeFileSync(logFilePath, logData);
      } catch (err) {
        console.error('Failed to write debug log file:', err);
      }
      res.json({
        message: 'Late fee processing completed',
        generated: results.length,
        skippedWithoutLateFeeHead: skipped,
        results
      });
    }
  } catch (error) {
    log(`[ERROR] Caught exception in processLateFees: ${error.message}\n${error.stack}`);
    try {
      fs.writeFileSync(logFilePath, logData);
    } catch (err) {
      console.error('Failed to write debug log file in catch:', err);
    }
    if (res) res.status(500).json({ message: 'Error processing late fees', error: error.message });
    console.error('Late Fee Processing Error:', error);
  }
};

/**
 * Resolve due date for a hostel/transport late-fee term using the student's academic calendar.
 * Pass semesterCache (Map) to avoid repeating the same calendar SQL for every student.
 */
const resolveServiceTermDueDate = async (term, student, studentYear, semesterCache = null) => {
  const mode = term.dueDateMode === 'fixed' ? 'fixed' : 'offset';

  if (mode === 'fixed') {
    if (!term.fixedDueDate) return null;
    const raw = term.fixedDueDate instanceof Date
      ? term.fixedDueDate.toISOString().slice(0, 10)
      : String(term.fixedDueDate).slice(0, 10);
    const parts = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!parts) return null;
    const dueDate = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
    dueDate.setHours(0, 0, 0, 0);
    return dueDate;
  }

  const batchKey = String(student.batch || '').split('-')[0].trim();
  if (!batchKey || !student.course || !student.college) return null;

  const cacheKey = `${student.college}|${student.course}|${batchKey}|${studentYear}`;
  let semesters = semesterCache?.get(cacheKey);
  if (!semesters) {
    const query = `
      SELECT s.semester_number, s.start_date
      FROM semesters s
      JOIN courses c ON s.course_id = c.id
      JOIN colleges cl ON s.college_id = cl.id
      WHERE c.name = ?
        AND s.batch = ?
        AND s.year_of_study = ?
        AND cl.name = ?
        AND s.college_id IS NOT NULL
        AND s.start_date IS NOT NULL
    `;
    const [rows] = await db.query(query, [
      student.course,
      batchKey,
      studentYear,
      student.college
    ]);
    semesters = rows || [];
    if (semesterCache) semesterCache.set(cacheKey, semesters);
  }

  const targetSem = Number(term.referenceSemester) || 1;
  const semMatch = (semesters || []).find(
    (s) => Number(s.semester_number) === targetSem && s.start_date
  );
  if (!semMatch) return null;

  const raw = String(semMatch.start_date).slice(0, 10);
  const parts = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let dueDate;
  if (parts) {
    dueDate = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  } else {
    dueDate = new Date(semMatch.start_date);
  }
  dueDate.setDate(dueDate.getDate() + (Number(term.dueOffsetDays) || 0));
  dueDate.setHours(0, 0, 0, 0);
  return Number.isNaN(dueDate.getTime()) ? null : dueDate;
};

/** Build allocation from preloaded transactions (no DB hit). */
const allocateServiceTermsFromTxns = ({
  txns = [],
  defaultTerms,
  demandTotal
}) => {
  let paidAmount = 0;
  let declarationConcession = 0;
  let applicationConcession = 0;
  txns.forEach((t) => {
    const amt = Number(t.amount) || 0;
    if (t.transactionType === 'DEBIT') paidAmount += amt;
    else if (t.transactionType === 'CREDIT') {
      if (isDeclarationConcessionTxn(t)) declarationConcession += amt;
      else applicationConcession += amt;
    }
  });

  const terms = (defaultTerms || []).map((t, idx) => ({
    termNumber: Number(t.termNumber) || idx + 1,
    percentage: Number(t.percentage) || 0
  }));

  return allocateTermBalances({
    totalAmount: demandTotal,
    terms: terms.length ? terms : [{ termNumber: 1, percentage: 100 }],
    paidAmount,
    declarationConcession,
    applicationConcession
  });
};

const buildServiceTermAllocation = async ({
  studentId,
  feeHeadId,
  academicYear,
  studentYear,
  defaultTerms,
  demandTotal
}) => {
  const txnFilter = {
    studentId,
    feeHead: feeHeadId,
    studentYear: String(studentYear),
    status: { $nin: ['cancelled', 'transferred'] }
  };
  const txns = await Transaction.find(txnFilter).lean();
  return allocateServiceTermsFromTxns({ txns, defaultTerms, demandTotal });
};

const chunkArray = (arr, size) => {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

// @desc    Process Hostel/Transport late fees from ServiceLateFeeConfig
// @route   POST /api/late-fees/process-service
const processServiceLateFees = async (req, res) => {
  try {
    const type = req?.body?.type || req?.query?.type || null;
    const academicYear = req?.body?.academicYear || req?.query?.academicYear || null;
    const configId = req?.body?.configId || req?.query?.configId || null;

    const filter = { isActive: { $ne: false } };
    if (type) filter.type = String(type).toUpperCase();
    if (academicYear) filter.academicYear = String(academicYear).trim();
    if (configId) filter._id = configId;

    const configs = await ServiceLateFeeConfig.find(filter)
      .populate('applicableFeeHead', 'name code')
      .populate('lateFeeRules.lateFeeHead', 'name code');

    const defaultConfigs = await DefaultLateFeeConfig.find({ isActive: true })
      .populate('lateFeeHead', 'name code');

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const results = [];
    let skipped = 0;
    const semesterCache = new Map();

    for (const config of configs) {
      try {
      const applicableHead = config.applicableFeeHead;
      if (!applicableHead?._id && !applicableHead) {
        skipped += 1;
        continue;
      }
      const applicableHeadId = applicableHead._id || applicableHead;
      const applicableHeadName = applicableHead.name || config.type;
      const termsCount = Number(config.defaultTermsCount) || (config.defaultTerms || []).length || 1;

      // Stamp term-division flag once for the year
      await StudentFee.updateMany(
        {
          feeHead: applicableHeadId,
          academicYear: config.academicYear,
          isActive: { $ne: false }
        },
        { $set: { isTermsDivided: termsCount > 1 } }
      );

      const rule = (config.lateFeeRules || []).find(
        (r) => Number(r.termsCount) === termsCount
      );
      const fallbackDefault = defaultConfigs.find(
        (c) => Number(c.termsCount) === termsCount
      );

      const demandHead = rule?.lateFeeHead || fallbackDefault?.lateFeeHead || null;
      if (!demandHead) {
        skipped += 1;
        continue;
      }
      const demandHeadId = demandHead._id || demandHead;

      if (!rule || !(rule.terms || []).some((t) => Number(t.lateFeeAmount) > 0)) {
        skipped += 1;
        continue;
      }

      const activeTerms = (rule.terms || []).map((rt, idx) => {
        const dt = fallbackDefault
          ? (fallbackDefault.terms || []).find((t) => Number(t.termNumber) === Number(rt.termNumber))
          : null;
        return {
          termNumber: Number(rt.termNumber) || idx + 1,
          lateFeeAmount: Number(rt.lateFeeAmount) || 0,
          dueDateMode: rt.dueDateMode || dt?.dueDateMode || 'offset',
          referenceSemester: rt.referenceSemester || dt?.referenceSemester || 1,
          dueOffsetDays: (rt.dueOffsetDays !== undefined && rt.dueOffsetDays !== null)
            ? Number(rt.dueOffsetDays)
            : (Number(dt?.dueOffsetDays) || 0),
          fixedDueDate: rt.fixedDueDate || dt?.fixedDueDate || null,
          dueDescription: rt.dueDescription || dt?.dueDescription || `Term ${Number(rt.termNumber) || idx + 1} Late Fee`
        };
      }).filter((t) => Number(t.lateFeeAmount) > 0);

      if (!activeTerms.length) {
        skipped += 1;
        continue;
      }

      // 1) Applicable-head demands for this academic year only
      const demands = await StudentFee.find({
        feeHead: applicableHeadId,
        academicYear: config.academicYear,
        isActive: { $ne: false }
      }).lean();

      const byStudent = {};
      for (const d of demands) {
        const key = `${d.studentId}|${d.studentYear}`;
        if (!byStudent[key]) {
          byStudent[key] = {
            studentId: d.studentId,
            studentName: d.studentName,
            college: d.college,
            course: d.course,
            branch: d.branch,
            stud_type: d.stud_type,
            studentYear: d.studentYear,
            semester: d.semester,
            amount: 0
          };
        }
        byStudent[key].amount += Number(d.amount) || 0;
      }

      const groups = Object.values(byStudent).filter((g) => g.amount > 0);
      if (!groups.length) continue;

      const studentIds = [...new Set(groups.map((g) => String(g.studentId)))];
      const studentYears = [...new Set(groups.map((g) => String(g.studentYear)))];

      // 2) Batch-load SQL student rows (chunked IN lists)
      const studentMap = new Map();
      for (const chunk of chunkArray(studentIds, 400)) {
        const placeholders = chunk.map(() => '?').join(',');
        const [rows] = await db.query(
          `SELECT admission_number, student_name, college, course, branch, batch, stud_type, current_year
           FROM students WHERE admission_number IN (${placeholders})`,
          chunk
        );
        (rows || []).forEach((r) => studentMap.set(String(r.admission_number), r));
      }

      // 3) Batch-load applicable-head + late-fee-head transactions for these students
      const allTxns = await Transaction.find({
        studentId: { $in: studentIds },
        feeHead: { $in: [applicableHeadId, demandHeadId] },
        studentYear: { $in: studentYears },
        status: { $nin: ['cancelled', 'transferred'] }
      }).lean();

      const applicableTxnMap = new Map(); // studentId|year -> txns
      const lateFeePaidMap = new Map(); // studentId|year -> paid sum
      for (const t of allTxns) {
        const sid = String(t.studentId);
        const sy = String(t.studentYear);
        const key = `${sid}|${sy}`;
        const headId = String(t.feeHead);
        if (headId === String(applicableHeadId)) {
          if (!applicableTxnMap.has(key)) applicableTxnMap.set(key, []);
          applicableTxnMap.get(key).push(t);
        }
        if (headId === String(demandHeadId) && t.transactionType === 'DEBIT') {
          lateFeePaidMap.set(key, (lateFeePaidMap.get(key) || 0) + (Number(t.amount) || 0));
        }
      }

      // 4) Batch-load existing late-fee demands for this year
      const existingLateFees = await StudentFee.find({
        studentId: { $in: studentIds },
        feeHead: demandHeadId,
        academicYear: config.academicYear,
        studentYear: { $in: studentYears }
      });
      const existingByKey = new Map(); // studentId|year|term -> docs[]
      for (const item of existingLateFees) {
        const key = `${item.studentId}|${item.studentYear}|${item.termNumber}`;
        if (!existingByKey.has(key)) existingByKey.set(key, []);
        existingByKey.get(key).push(item);
      }

      const toCreate = [];
      const toDeleteIds = [];

      for (const group of groups) {
        try {
          const student = studentMap.get(String(group.studentId)) || {
            admission_number: group.studentId,
            student_name: group.studentName,
            college: group.college,
            course: group.course,
            branch: group.branch,
            batch: null,
            stud_type: group.stud_type,
            current_year: group.studentYear
          };

          const txnKey = `${group.studentId}|${group.studentYear}`;
          const allocation = allocateServiceTermsFromTxns({
            txns: applicableTxnMap.get(txnKey) || [],
            defaultTerms: config.defaultTerms,
            demandTotal: group.amount
          });

          for (const term of activeTerms) {
            const dueDate = await resolveServiceTermDueDate(
              term,
              student,
              group.studentYear,
              semesterCache
            );
            if (!dueDate) continue;

            const isOverdue = today > dueDate;
            const isUnderpaid = isUnderpaidThroughTerm(allocation, term.termNumber);
            const remarksBase = `${applicableHeadName} (${config.academicYear}) - ${term.dueDescription || `Term ${term.termNumber}`} - ₹${term.lateFeeAmount}`;
            const remarks = buildLateFeeRemarks(remarksBase, dueDate);

            const existKey = `${group.studentId}|${group.studentYear}|${term.termNumber}`;
            const existingForTerm = existingByKey.get(existKey) || [];
            const matchingLateFee = existingForTerm.find((item) => {
              const base = stripLateFeeDateSuffix(item.remarks);
              if (base === remarksBase || item.remarks === remarks) return true;
              const r = String(item.remarks || '');
              return r.includes(`${applicableHeadName} (${config.academicYear})`)
                && Number(item.termNumber) === Number(term.termNumber);
            });

            const lateFeePaid = lateFeePaidMap.get(txnKey) || 0;

            if (isOverdue && isUnderpaid) {
              if (!matchingLateFee) {
                toCreate.push({
                  studentId: group.studentId,
                  studentName: student.student_name || group.studentName || '',
                  feeHead: demandHeadId,
                  termNumber: term.termNumber,
                  college: student.college || group.college || 'ANY',
                  course: student.course || group.course || 'ANY',
                  branch: student.branch || group.branch || 'ANY',
                  academicYear: config.academicYear,
                  studentYear: group.studentYear,
                  semester: group.semester || null,
                  amount: term.lateFeeAmount,
                  remarks,
                  stud_type: student.stud_type || group.stud_type
                });
                results.push({
                  type: config.type,
                  academicYear: config.academicYear,
                  student: group.studentId,
                  status: 'Generated',
                  amount: term.lateFeeAmount,
                  term: term.termNumber,
                  dueDate: formatLateFeeDate(dueDate),
                  appliedDate: formatLateFeeDate(today)
                });
              } else if (lateFeePaid === 0) {
                let updated = false;
                const syncedRemarks = buildLateFeeRemarks(remarksBase, dueDate, {
                  appliedDate: matchingLateFee.createdAt || today,
                  existingRemarks: matchingLateFee.remarks
                });
                if (matchingLateFee.remarks !== syncedRemarks) {
                  matchingLateFee.remarks = syncedRemarks;
                  updated = true;
                }
                if (Number(matchingLateFee.amount) !== Number(term.lateFeeAmount)) {
                  matchingLateFee.amount = term.lateFeeAmount;
                  updated = true;
                }
                if (updated) {
                  await matchingLateFee.save();
                  results.push({
                    type: config.type,
                    academicYear: config.academicYear,
                    student: group.studentId,
                    status: 'Updated',
                    amount: term.lateFeeAmount,
                    term: term.termNumber,
                    dueDate: formatLateFeeDate(dueDate),
                    appliedDate: extractAppliedDateLabel(syncedRemarks) || formatLateFeeDate(matchingLateFee.createdAt || today)
                  });
                }
              }
            } else {
              for (const item of existingForTerm) {
                const base = stripLateFeeDateSuffix(item.remarks);
                const isOurs = base === remarksBase
                  || item.remarks === remarks
                  || String(item.remarks || '').includes(`${applicableHeadName} (${config.academicYear})`);
                if (!isOurs) continue;
                if (lateFeePaid === 0) {
                  toDeleteIds.push(item._id);
                  results.push({
                    type: config.type,
                    academicYear: config.academicYear,
                    student: group.studentId,
                    status: 'Removed (not overdue / paid)',
                    amount: item.amount,
                    term: term.termNumber
                  });
                }
              }
            }
          }
        } catch (groupErr) {
          console.error(
            `[processServiceLateFees] Student ${group?.studentId} / ${config?.academicYear} failed (continuing):`,
            groupErr?.message || groupErr
          );
        }
      }

      if (toCreate.length) {
        try {
          await StudentFee.insertMany(toCreate, { ordered: false });
        } catch (insertErr) {
          // ordered:false may still throw on partial duplicate write errors — log and continue
          console.error(
            `[processServiceLateFees] insertMany partial error for ${config?.type} ${config?.academicYear}:`,
            insertErr?.message || insertErr
          );
        }
      }
      if (toDeleteIds.length) {
        await StudentFee.deleteMany({ _id: { $in: toDeleteIds } });
      }
      } catch (configErr) {
        skipped += 1;
        console.error(
          `[processServiceLateFees] Config ${config?.type} ${config?.academicYear} failed (continuing):`,
          configErr?.message || configErr
        );
        if (configErr?.stack) console.error(configErr.stack);
      }
    }

    if (res) {
      res.json({
        message: 'Hostel/Transport late fee processing completed',
        generated: results.filter((r) => r.status === 'Generated').length,
        updated: results.filter((r) => r.status === 'Updated').length,
        skippedConfigs: skipped,
        results
      });
    }
    return results;
  } catch (error) {
    console.error('Service Late Fee Processing Error:', error?.message || error);
    if (error?.stack) console.error(error.stack);
    if (res) {
      return res.status(500).json({ message: 'Error processing hostel/transport late fees', error: error.message });
    }
    return null;
  }
};

// @desc    Get Hostel/Transport year configs
// @route   GET /api/late-fees/service-config
const getServiceLateFeeConfigs = async (req, res) => {
  try {
    const { type } = req.query;
    const filter = {};
    if (type) filter.type = String(type).toUpperCase();

    const configs = await ServiceLateFeeConfig.find(filter)
      .populate('applicableFeeHead', 'name code')
      .populate('lateFeeRules.lateFeeHead', 'name code')
      .sort({ academicYear: -1, type: 1 });

    res.json(configs);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching service late fee configs', error: error.message });
  }
};

const equalPctFallback = (mappedTerms) => {
  const hasAll = mappedTerms.every((t) => Number.isFinite(t.percentage) && t.percentage >= 0);
  if (hasAll) return mappedTerms;
  const base = Math.floor(100 / mappedTerms.length);
  const rem = 100 - base * mappedTerms.length;
  return mappedTerms.map((t, i) => ({
    ...t,
    percentage: base + (i === mappedTerms.length - 1 ? rem : 0)
  }));
};

const populateServiceConfig = (id) =>
  ServiceLateFeeConfig.findById(id)
    .populate('applicableFeeHead', 'name code')
    .populate('lateFeeRules.lateFeeHead', 'name code');

// @desc    Save year default terms only (applicable head + terms count + % split)
// @route   POST /api/late-fees/service-config
// Does NOT touch lateFeeRules — those are saved separately.
const saveServiceLateFeeConfig = async (req, res) => {
  try {
    const {
      _id,
      id,
      type,
      academicYear,
      applicableFeeHead,
      defaultTermsCount,
      defaultTerms,
      termsCount, // legacy alias
      terms, // legacy alias for defaultTerms
      isActive
    } = req.body;
    const configId = _id || id;

    if (!type || !['HOSTEL', 'TRANSPORT'].includes(String(type).toUpperCase())) {
      return res.status(400).json({ message: 'type must be HOSTEL or TRANSPORT' });
    }
    if (!academicYear || !String(academicYear).trim()) {
      return res.status(400).json({ message: 'academicYear is required' });
    }
    if (!applicableFeeHead) {
      return res.status(400).json({ message: 'applicableFeeHead is required' });
    }

    const count = Number(defaultTermsCount || termsCount);
    if (!count || count < 1) {
      return res.status(400).json({ message: 'defaultTermsCount must be at least 1' });
    }

    const srcTerms = Array.isArray(defaultTerms) && defaultTerms.length
      ? defaultTerms
      : (Array.isArray(terms) ? terms : []);

    if (!srcTerms.length) {
      return res.status(400).json({ message: 'defaultTerms are required' });
    }

    let mappedTerms = equalPctFallback(
      srcTerms.map((t, idx) => ({
        termNumber: Number(t.termNumber) || idx + 1,
        percentage: Number(t.percentage)
      }))
    ).slice(0, count);

    while (mappedTerms.length < count) {
      mappedTerms.push({ termNumber: mappedTerms.length + 1, percentage: 0 });
    }
    mappedTerms = equalPctFallback(mappedTerms);

    const pctSum = mappedTerms.reduce((s, t) => s + (Number(t.percentage) || 0), 0);
    if (Math.abs(pctSum - 100) > 0.01) {
      return res.status(400).json({
        message: `Default term percentages must total 100% (currently ${pctSum}%)`
      });
    }

    const normalizedType = String(type).toUpperCase();
    const normalizedYear = String(academicYear).trim();

    const yearDefaults = {
      type: normalizedType,
      academicYear: normalizedYear,
      applicableFeeHead,
      defaultTermsCount: count,
      defaultTerms: mappedTerms,
      isActive: isActive !== undefined ? !!isActive : true
    };

    let config;
    if (configId) {
      config = await ServiceLateFeeConfig.findByIdAndUpdate(
        configId,
        { $set: yearDefaults },
        { new: true, runValidators: true }
      );
      if (!config) return res.status(404).json({ message: 'Service config not found' });
    } else {
      config = await ServiceLateFeeConfig.findOneAndUpdate(
        { type: normalizedType, academicYear: normalizedYear },
        {
          $set: yearDefaults,
          $setOnInsert: { lateFeeRules: [] }
        },
        { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
      );
    }

    const populated = await populateServiceConfig(config._id);

    // Mark applicable-head demands for this year as terms-divided so Fee Collection
    // uses the saved default % split immediately (not only after late-fee sync).
    await StudentFee.updateMany(
      {
        feeHead: applicableFeeHead,
        academicYear: normalizedYear,
        isActive: { $ne: false }
      },
      { $set: { isTermsDivided: count > 1 } }
    );

    res.status(configId ? 200 : 201).json(populated);
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        message: 'A configuration already exists for this type and academic year'
      });
    }
    res.status(500).json({ message: 'Error saving year default terms', error: error.message });
  }
};

// @desc    Upsert one late-fee rule (by termsCount) for a year — independent of defaultTermsCount
// @route   POST /api/late-fees/service-config/late-fee-rule
const saveServiceLateFeeRule = async (req, res) => {
  try {
    const { type, academicYear, termsCount, lateFeeHead, terms } = req.body;

    if (!type || !['HOSTEL', 'TRANSPORT'].includes(String(type).toUpperCase())) {
      return res.status(400).json({ message: 'type must be HOSTEL or TRANSPORT' });
    }
    if (!academicYear || !String(academicYear).trim()) {
      return res.status(400).json({ message: 'academicYear is required' });
    }
    if (!termsCount || Number(termsCount) < 1) {
      return res.status(400).json({ message: 'termsCount must be at least 1' });
    }
    if (!lateFeeHead) {
      return res.status(400).json({ message: 'lateFeeHead is required' });
    }
    if (!Array.isArray(terms) || terms.length === 0) {
      return res.status(400).json({ message: 'At least one late-fee term is required' });
    }

    const normalizedType = String(type).toUpperCase();
    const normalizedYear = String(academicYear).trim();
    const count = Number(termsCount);

    const rule = {
      termsCount: count,
      lateFeeHead,
      terms: terms.map((t, idx) => ({
        termNumber: Number(t.termNumber) || idx + 1,
        lateFeeAmount: Number(t.lateFeeAmount ?? t.amount) || 0,
        dueDateMode: t.dueDateMode || 'offset',
        referenceSemester: Number(t.referenceSemester) || 1,
        dueOffsetDays: Number(t.dueOffsetDays ?? t.offsetDays) || 0,
        fixedDueDate: t.fixedDueDate || null,
        dueDescription: t.dueDescription || `Term ${Number(t.termNumber) || idx + 1} Late Fee`
      }))
    };

    let config = await ServiceLateFeeConfig.findOne({ type: normalizedType, academicYear: normalizedYear });
    if (!config) {
      return res.status(400).json({
        message: 'Save year default terms first (Section 1), then add late-fee rules for any terms count'
      });
    }

    const rules = Array.isArray(config.lateFeeRules) ? [...config.lateFeeRules] : [];
    const existingIdx = rules.findIndex((r) => Number(r.termsCount) === count);
    if (existingIdx >= 0) {
      rules[existingIdx] = { ...rules[existingIdx].toObject?.() || rules[existingIdx], ...rule };
    } else {
      rules.push(rule);
    }
    rules.sort((a, b) => Number(a.termsCount) - Number(b.termsCount));
    config.lateFeeRules = rules;
    await config.save();

    const populated = await populateServiceConfig(config._id);
    res.json(populated);
  } catch (error) {
    res.status(500).json({ message: 'Error saving late fee rule', error: error.message });
  }
};

// @desc    Delete one late-fee rule by termsCount from a year config
// @route   DELETE /api/late-fees/service-config/:id/late-fee-rule/:termsCount
const deleteServiceLateFeeRule = async (req, res) => {
  try {
    const termsCount = Number(req.params.termsCount);
    const config = await ServiceLateFeeConfig.findById(req.params.id);
    if (!config) return res.status(404).json({ message: 'Service config not found' });

    config.lateFeeRules = (config.lateFeeRules || []).filter(
      (r) => Number(r.termsCount) !== termsCount
    );
    await config.save();

    const populated = await populateServiceConfig(config._id);
    res.json(populated);
  } catch (error) {
    res.status(500).json({ message: 'Error removing late fee rule', error: error.message });
  }
};

// @desc    Delete entire Hostel/Transport year config
// @route   DELETE /api/late-fees/service-config/:id
const deleteServiceLateFeeConfig = async (req, res) => {
  try {
    const deleted = await ServiceLateFeeConfig.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ message: 'Service late fee config not found' });
    res.json({ message: 'Service late fee configuration removed' });
  } catch (error) {
    res.status(500).json({ message: 'Error removing service late fee config', error: error.message });
  }
};

module.exports = {
  getConfigs,
  saveConfig,
  deleteConfig,
  processLateFees,
  processServiceLateFees,
  getDefaultConfigs,
  saveDefaultConfig,
  deleteDefaultConfig,
  getServiceLateFeeConfigs,
  saveServiceLateFeeConfig,
  saveServiceLateFeeRule,
  deleteServiceLateFeeRule,
  deleteServiceLateFeeConfig,
  buildStudentTermAllocation,
  allocateServiceTermsFromTxns,
  parseLateFeeDueDate,
  stripLateFeeDateSuffix
};
