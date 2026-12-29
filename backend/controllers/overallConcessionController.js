const db = require('../config/sqlDb');
const admissionsDb = require('../config/admissionsDb');
const { connectTransportDB, getTransportConnection } = require('../config/dbTransport');
const { connectHostelDB, getHostelConnection } = require('../config/dbHostel');
const StudentFee = require('../models/StudentFee');
const FeeHead = require('../models/FeeHead');
const FeeStructure = require('../models/FeeStructure');
const OverallConcessionRequest = require('../models/OverallConcessionRequest');
const collegeScope = require('../utils/collegeScope');
const courseScope = require('../utils/courseScope');
const {
  formatConcessionEntry,
  mapStoredEntryForResponse,
  resolveStudentFeeAmount,
  getConcessionAmount,
  normalizeSemester,
  normalizeConcessionType,
  buildFeeHeadMaps,
  resolveFeeHeadId
} = require('../utils/overallConcessionFees');
const { syncStandardFees } = require('../services/studentFeeSyncService');
const {
  validateRevisedEntriesAgainstStructures,
  applyRevisedConcessionTransactions,
  cancelDeclarationConcessionTransactions
} = require('../services/overallConcessionRevisedService');

// @desc    Get all students with their overall concessions (revised fees)
// @route   GET /api/overall-concessions
const getOverallConcessions = async (req, res) => {
    try {
        const { college, collegeId, college_id, course, courseId, course_id, branch, batch, search } = req.query;

        // Dynamic college scoping (supports college name or numeric college_id)
        const collegeResult = await collegeScope.resolveCollegeScope({
            user: req.user,
            college,
            collegeId: collegeId || college_id
        });
        if (!collegeResult.allowed) {
            return res.json([]);
        }

        // Dynamic course scoping (supports course name or numeric course_id)
        const courseResult = await courseScope.resolveCourseScope({
            user: req.user,
            course,
            courseId: courseId || course_id,
            collegeIds: collegeResult.collegeIds
        });
        if (!courseResult.allowed) {
            return res.json([]);
        }

        // 1. Query students matching filters
        let sqlQuery = `SELECT id, admission_number, pin_no, student_name, college, course, branch, batch, current_year, current_semester, stud_type, student_status FROM students WHERE 1=1`;
        const params = [];

        if (collegeResult.collegeIds.length > 0) {
            sqlQuery += ` AND (college_id IN (${collegeResult.collegeIds.map(() => '?').join(',')}) OR college IN (${collegeResult.collegeNames.map(() => '?').join(',')}))`;
            params.push(...collegeResult.collegeIds, ...collegeResult.collegeNames);
        }

        if (courseResult.courseIds.length > 0) {
            sqlQuery += ` AND (course_id IN (${courseResult.courseIds.map(() => '?').join(',')}) OR course IN (${courseResult.courseNames.map(() => '?').join(',')}))`;
            params.push(...courseResult.courseIds, ...courseResult.courseNames);
        }

        if (branch) {
            sqlQuery += ` AND branch = ?`;
            params.push(branch);
        }
        if (batch) {
            sqlQuery += ` AND batch = ?`;
            params.push(batch);
        }

        const isSuperAdminUser = String(req.user?.role || '').trim().toLowerCase() === 'superadmin';
        const userPerms = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
        const hasBulkWritePerm = userPerms.includes('overall_concession_bulk_write')
            || userPerms.includes('overall_concession_bulk')
            || (userPerms.includes('/overall-concessions') && !userPerms.some(p => String(p).startsWith('overall_concession_')));
        if (!isSuperAdminUser && req.user?.bulkLoadBatchRestricted && hasBulkWritePerm) {
            const allowedBatches = Array.isArray(req.user.batches) ? req.user.batches.filter(Boolean) : [];
            if (allowedBatches.length === 0) {
                return res.json([]);
            }
            sqlQuery += ` AND batch IN (${allowedBatches.map(() => '?').join(',')})`;
            params.push(...allowedBatches);
        }
        if (search) {
            sqlQuery += ` AND (student_name LIKE ? OR admission_number LIKE ? OR pin_no LIKE ?)`;
            const searchPattern = `%${search}%`;
            params.push(searchPattern, searchPattern, searchPattern);
        }

        sqlQuery += ` ORDER BY CASE WHEN pin_no IS NULL OR pin_no = '' OR pin_no = '-' THEN 1 ELSE 0 END, pin_no ASC, admission_number ASC`;

        const [students] = await db.query(sqlQuery, params);

        if (students.length === 0) {
            return res.json([]);
        }

        // 2. Fetch all concessions (revised fees) from MongoDB for these students
        const studentIds = students.map(s => s.admission_number);
        const approvedRequests = await OverallConcessionRequest.find({
            admissionNumber: { $in: studentIds },
            status: 'APPROVED'
        }).sort({ updatedAt: -1, createdAt: -1 }).lean();

        const feeHeads = await FeeHead.find({}).lean();
        const { codeMap } = buildFeeHeadMaps(feeHeads);

        // Map concessions by student admission_number
        const concessionMap = {};
        studentIds.forEach(id => {
            concessionMap[id] = [];
        });

        const studentStatusByAdm = {};
        students.forEach(s => {
            studentStatusByAdm[s.admission_number] = s.student_status || '';
        });

        const processedStudents = new Set();
        approvedRequests.forEach(req => {
            const stStatus = studentStatusByAdm[req.admissionNumber];
            if (stStatus && /cancel/i.test(stStatus)) return; // Skip concessions for admission-cancelled students

            if (!processedStudents.has(req.admissionNumber)) {
                processedStudents.add(req.admissionNumber);
                const fees = req.concessions || [];
                concessionMap[req.admissionNumber] = fees.map((rf, idx) => ({
                    id: `${req._id.toString()}_${idx}`,
                    ...mapStoredEntryForResponse(rf, feeHeads, codeMap)
                }));
            }
        });

        // 3. Fetch standard fee structures for these students
        const studentColleges = [...new Set(students.map(s => s.college).filter(Boolean))];
        const studentCourses = [...new Set(students.map(s => s.course).filter(Boolean))];
        const studentBatches = [...new Set(students.map(s => s.batch).filter(Boolean))];

        const structures = await FeeStructure.find({
            college: { $in: studentColleges },
            course: { $in: studentCourses },
            batch: { $in: studentBatches }
        }).populate('feeHead', 'name code').lean();

        // Build standard fees lookup per student
        const standardFeesMap = {};
        students.forEach(s => {
            const studentCat = (s.stud_type || 'Regular').trim().toUpperCase();
            const candidateStructures = structures.filter(fs =>
                fs.college === s.college &&
                fs.course === s.course &&
                fs.batch === s.batch &&
                (fs.branch === s.branch || !fs.branch || fs.branch === 'ALL')
            );

            // Group candidate structures by feeHeadId + studentYear + semester
            // Strictly match the student's quota (stud_type), preferring branch-specific over 'ALL'
            const structMap = new Map();
            candidateStructures.forEach(fs => {
                const fsCat = (fs.category || 'Regular').trim().toUpperCase();
                if (fsCat !== studentCat) return;

                const isExactBranch = Boolean(s.branch && fs.branch === s.branch);
                const fhId = (fs.feeHead?._id || fs.feeHead || '').toString();
                const semKey = fs.semester ?? 'Y';
                const key = `${fhId}_${fs.studentYear}_${semKey}`;

                if (!structMap.has(key) || (isExactBranch && !structMap.get(key).isExactBranch)) {
                    structMap.set(key, { fs, isExactBranch });
                }
            });

            const matched = Array.from(structMap.values()).map(v => v.fs);
            standardFeesMap[s.admission_number] = matched.map(fs => {
                const fhId = (fs.feeHead?._id || fs.feeHead || '').toString();
                const code = fs.feeHead?.code || codeMap[fhId] || '';
                const fhObj = feeHeads.find(h => String(h._id) === fhId);
                return {
                    feeHeadId: fhId,
                    feeHeadCode: code,
                    feeHeadName: fs.feeHead?.name || fhObj?.name || code || 'Fee Component',
                    studentYear: fs.studentYear,
                    semester: fs.semester ?? null,
                    amount: Number(fs.amount) || 0
                };
            });
        });

        // 3b. Fetch transport original fees for these students (if approved transport requests or demands exist)
        const trnHead = feeHeads.find(h =>
            (h.code && ['TRN01', 'TRN'].includes(h.code.trim().toUpperCase())) ||
            /transport/i.test(h.name)
        );
        if (trnHead) {
            const trnHeadId = trnHead._id.toString();
            const trnHeadCode = trnHead.code || 'TRN01';
            const trnHeadName = trnHead.name || 'Transport Fee';

            const studentAdmNos = students.map(s => s.admission_number).filter(Boolean);
            const studentAdmKeyMap = new Map();
            students.forEach(s => {
                const key = String(s.admission_number || '').trim().toUpperCase();
                studentAdmKeyMap.set(key, s);
            });

            const transportFaresMap = {}; // admKey -> { [studentYear]: amount }

            // A. Check StudentFee for existing transport demands
            try {
                const sfList = await StudentFee.find({
                    studentId: { $in: studentAdmNos },
                    feeHead: trnHead._id
                }).lean();

                sfList.forEach(sf => {
                    const key = String(sf.studentId || '').trim().toUpperCase();
                    const yr = Number(sf.studentYear);
                    const amt = Number(sf.amount) || 0;
                    if (yr > 0 && amt > 0) {
                        if (!transportFaresMap[key]) transportFaresMap[key] = {};
                        transportFaresMap[key][yr] = amt;
                    }
                });
            } catch (sfErr) {
                console.error('Error fetching StudentFee for transport in getOverallConcessions:', sfErr.message);
            }

            // B. Check approved requests in dbTransport.transport_requests
            try {
                const tConn = getTransportConnection() || await connectTransportDB();
                if (tConn && tConn.readyState === 1) {
                    const trList = await tConn.db.collection('transport_requests').find({
                        admission_number: { $in: studentAdmNos },
                        status: { $regex: /^approved$/i }
                    }).toArray();

                    trList.forEach(tr => {
                        const key = String(tr.admission_number || '').trim().toUpperCase();
                        const s = studentAdmKeyMap.get(key);
                        let yr = tr.year_of_study !== undefined && tr.year_of_study !== null
                            ? Number(tr.year_of_study)
                            : (tr.yearOfStudy !== undefined && tr.yearOfStudy !== null ? Number(tr.yearOfStudy) : null);

                        if (!yr || isNaN(yr) || yr <= 0) {
                            const batchYear = parseInt(String(s?.batch || '').split('-')[0], 10);
                            const reqAy = String(tr.academicYear || tr.academic_year || '').trim();
                            const ayMatch = reqAy.match(/^(\d{4})/);
                            if (!isNaN(batchYear) && ayMatch) {
                                const ayStart = parseInt(ayMatch[1], 10);
                                const diff = ayStart - batchYear + 1;
                                if (diff >= 1 && diff <= 10) yr = diff;
                            }
                        }
                        if (!yr || isNaN(yr) || yr <= 0) {
                            yr = Number(s?.current_year) || 1;
                        }

                        const fare = Number(tr.fare !== undefined ? tr.fare : tr.amount) || 0;
                        if (yr > 0 && fare > 0) {
                            if (!transportFaresMap[key]) transportFaresMap[key] = {};
                            if (!transportFaresMap[key][yr]) {
                                transportFaresMap[key][yr] = fare;
                            }
                        }
                    });
                }
            } catch (tErr) {
                console.error('Error fetching dbTransport requests in getOverallConcessions:', tErr.message);
            }

            // Attach resolved transport standard fees to each student's standardFeesMap
            students.forEach(s => {
                const adm = s.admission_number;
                const key = String(adm || '').trim().toUpperCase();
                const faresByYear = transportFaresMap[key];
                if (faresByYear) {
                    if (!standardFeesMap[adm]) {
                        standardFeesMap[adm] = [];
                    }
                    Object.entries(faresByYear).forEach(([yr, amt]) => {
                        const yrNum = Number(yr);
                        const exists = standardFeesMap[adm].some(
                            sf => sf.feeHeadId === trnHeadId && Number(sf.studentYear) === yrNum
                        );
                        if (!exists && amt > 0) {
                            standardFeesMap[adm].push({
                                feeHeadId: trnHeadId,
                                feeHeadCode: trnHeadCode,
                                feeHeadName: trnHeadName,
                                studentYear: yrNum,
                                semester: null,
                                amount: amt
                            });
                        }
                    });
                }
            });
        }

        // 3c. Fetch hostel original fees for these students (if approved/active hostel requests or demands exist)
        const hstHead = feeHeads.find(h =>
            h.code && h.code.trim().toUpperCase() === 'HST01'
        );
        if (hstHead) {
            const hstHeadId = hstHead._id.toString();
            const hstHeadCode = hstHead.code || 'HST01';
            const hstHeadName = hstHead.name || 'Hostel Fee';

            const studentAdmNos = students.map(s => s.admission_number).filter(Boolean);
            const studentAdmVariants = Array.from(new Set(
                studentAdmNos.flatMap(a => {
                    const t = String(a).trim();
                    return [a, t, t.toUpperCase(), t.toLowerCase()];
                }).filter(Boolean)
            ));
            const studentAdmKeyMap = new Map();
            students.forEach(s => {
                const key = String(s.admission_number || '').trim().toUpperCase();
                studentAdmKeyMap.set(key, s);
            });

            const hostelFaresMap = {}; // admKey -> { [studentYear]: amount }

            // A. Check StudentFee for existing hostel demands
            try {
                const sfList = await StudentFee.find({
                    studentId: { $in: studentAdmNos },
                    feeHead: hstHead._id
                }).lean();

                sfList.forEach(sf => {
                    const key = String(sf.studentId || '').trim().toUpperCase();
                    const yr = Number(sf.studentYear);
                    const amt = Number(sf.amount) || 0;
                    if (yr > 0 && amt > 0) {
                        if (!hostelFaresMap[key]) hostelFaresMap[key] = {};
                        hostelFaresMap[key][yr] = amt;
                    }
                });
            } catch (sfErr) {
                console.error('Error fetching StudentFee for hostel in getOverallConcessions:', sfErr.message);
            }

            // B. Check active/approved requests in dbHostel.hostelrequests + feestructures
            try {
                const hConn = getHostelConnection() || await connectHostelDB();
                if (hConn && hConn.readyState === 1 && studentAdmVariants.length > 0) {
                    const hrList = await hConn.db.collection('hostelrequests').find({
                        admissionNumber: { $in: studentAdmVariants },
                        status: { $regex: /^(active|approved)$/i }
                    }).sort({ updatedAt: -1 }).toArray();

                    if (hrList.length > 0) {
                        const academicYears = [...new Set(hrList.map(r => String(r.academicYear || r.academic_year || '').trim()).filter(Boolean))];
                        const hostelIds = [...new Set(hrList.map(r => r.hostelId).filter(Boolean))];
                        const hostelStructures = (academicYears.length > 0 && hostelIds.length > 0)
                            ? await hConn.db.collection('feestructures').find({
                                academicYear: { $in: academicYears },
                                hostelId: { $in: hostelIds },
                                feeType: { $regex: /^hostel[ _-]?fee$/i },
                                isActive: true
                            }).toArray()
                            : [];

                        hrList.forEach(hr => {
                            const key = String(hr.admissionNumber || '').trim().toUpperCase();
                            const s = studentAdmKeyMap.get(key);
                            if (!s) return;

                            let yr = hr.sdmsYearOfStudy !== undefined && hr.sdmsYearOfStudy !== null
                                ? Number(hr.sdmsYearOfStudy)
                                : (hr.yearOfStudy !== undefined && hr.yearOfStudy !== null ? Number(hr.yearOfStudy) : null);

                            const ay = String(hr.academicYear || hr.academic_year || '').trim();
                            if (!yr || isNaN(yr) || yr <= 0) {
                                const batchYear = parseInt(String(s.batch || '').split('-')[0], 10);
                                const ayMatch = ay.match(/^(\d{4})/);
                                if (!isNaN(batchYear) && ayMatch) {
                                    const ayStart = parseInt(ayMatch[1], 10);
                                    const diff = ayStart - batchYear + 1;
                                    if (diff >= 1 && diff <= 10) yr = diff;
                                }
                            }
                            if (!yr || isNaN(yr) || yr <= 0) {
                                yr = Number(s.current_year) || 1;
                            }

                            const sCourse = String(s.course || '').trim().toLowerCase();
                            const sBranch = String(s.branch || '').trim().toLowerCase();
                            const hIdStr = String(hr.hostelId || '');
                            const catIdStr = String(hr.hostelCategoryId || '');

                            const candidates = hostelStructures.filter(fs =>
                                String(fs.academicYear || '').trim() === ay &&
                                String(fs.course || '').trim().toLowerCase() === sCourse &&
                                Number(fs.year) === yr &&
                                String(fs.hostelId || '') === hIdStr &&
                                String(fs.categoryId || '') === catIdStr
                            );
                            const matchedStruct = candidates.find(fs => sBranch && String(fs.branch || '').trim().toLowerCase() === sBranch)
                                || candidates.find(fs => !fs.branch);

                            const legacyTotal = (Number(matchedStruct?.term1Fee) || 0) + (Number(matchedStruct?.term2Fee) || 0) + (Number(matchedStruct?.term3Fee) || 0);
                            const fare = Number(matchedStruct?.amount ?? (legacyTotal > 0 ? legacyTotal : 0)) || 0;
                            if (yr > 0 && fare > 0) {
                                if (!hostelFaresMap[key]) hostelFaresMap[key] = {};
                                if (!hostelFaresMap[key][yr]) {
                                    hostelFaresMap[key][yr] = fare;
                                }
                            }
                        });
                    }
                }
            } catch (hErr) {
                console.error('Error fetching dbHostel requests in getOverallConcessions:', hErr.message);
            }

            // Attach resolved hostel standard fees to each student's standardFeesMap
            students.forEach(s => {
                const adm = s.admission_number;
                const key = String(adm || '').trim().toUpperCase();
                const faresByYear = hostelFaresMap[key];
                if (faresByYear) {
                    if (!standardFeesMap[adm]) {
                        standardFeesMap[adm] = [];
                    }
                    Object.entries(faresByYear).forEach(([yr, amt]) => {
                        const yrNum = Number(yr);
                        const exists = standardFeesMap[adm].some(
                            sf => sf.feeHeadId === hstHeadId && Number(sf.studentYear) === yrNum
                        );
                        if (!exists && amt > 0) {
                            standardFeesMap[adm].push({
                                feeHeadId: hstHeadId,
                                feeHeadCode: hstHeadCode,
                                feeHeadName: hstHeadName,
                                studentYear: yrNum,
                                semester: null,
                                amount: amt
                            });
                        }
                    });
                }
            });
        }

        // 3d. Include any other active StudentFee demands added for each student
        try {
            const allStudentAdmNos = students.map(s => s.admission_number).filter(Boolean);
            if (allStudentAdmNos.length > 0) {
                const allDemands = await StudentFee.find({
                    studentId: { $in: allStudentAdmNos },
                    isActive: { $ne: false }
                }).lean();

                const feeHeadById = new Map();
                feeHeads.forEach(fh => feeHeadById.set(String(fh._id), fh));

                const admLookup = new Map();
                students.forEach(s => {
                    admLookup.set(String(s.admission_number || '').trim().toUpperCase(), s.admission_number);
                });

                const demandTotalsByAdm = {}; // adm -> { [`${fhId}_${yr}`]: { fhId, yr, amount } }
                allDemands.forEach(sf => {
                    const adm = admLookup.get(String(sf.studentId || '').trim().toUpperCase());
                    const fhId = sf.feeHead ? String(sf.feeHead) : '';
                    const yr = Number(sf.studentYear);
                    const amt = Number(sf.amount) || 0;
                    if (!adm || !fhId || !yr || amt <= 0) return;

                    if (!demandTotalsByAdm[adm]) demandTotalsByAdm[adm] = {};
                    const k = `${fhId}_${yr}`;
                    if (!demandTotalsByAdm[adm][k]) {
                        demandTotalsByAdm[adm][k] = { fhId, yr, amount: 0 };
                    }
                    demandTotalsByAdm[adm][k].amount += amt;
                });

                Object.entries(demandTotalsByAdm).forEach(([adm, entries]) => {
                    if (!standardFeesMap[adm]) standardFeesMap[adm] = [];
                    Object.values(entries).forEach(({ fhId, yr, amount }) => {
                        const exists = standardFeesMap[adm].some(
                            sf => sf.feeHeadId === fhId && Number(sf.studentYear) === yr
                        );
                        if (!exists && amount > 0) {
                            const fhObj = feeHeadById.get(fhId);
                            const code = fhObj?.code || codeMap[fhId] || '';
                            standardFeesMap[adm].push({
                                feeHeadId: fhId,
                                feeHeadCode: code,
                                feeHeadName: fhObj?.name || code || 'Fee Component',
                                studentYear: yr,
                                semester: null,
                                amount
                            });
                        }
                    });
                });
            }
        } catch (demandErr) {
            console.error('Error fetching StudentFee demands in getOverallConcessions:', demandErr.message);
        }

        // 4. Fetch merit status records for these students
        const meritMap = {};
        const studentIdsForMerit = students.map(s => s.id).filter(Boolean);
        const admissionNosForMerit = students.map(s => s.admission_number).filter(Boolean);
        const allMeritQueryIds = [...new Set([...studentIdsForMerit, ...admissionNosForMerit])];

        if (allMeritQueryIds.length > 0) {
            try {
                const [meritRows] = await db.query(
                    `SELECT id, student_id, student_year, merit_status, remarks
                     FROM student_merit_status
                     WHERE student_id IN (?)
                     ORDER BY student_year ASC`,
                    [allMeritQueryIds]
                );
                meritRows.forEach(m => {
                    const matchedStudent = students.find(
                        s => String(s.id) === String(m.student_id) || String(s.admission_number).trim() === String(m.student_id).trim()
                    );
                    const admKey = matchedStudent ? String(matchedStudent.admission_number).trim() : String(m.student_id).trim();
                    if (admKey) {
                        if (!meritMap[admKey]) meritMap[admKey] = [];
                        meritMap[admKey].push(m);
                    }
                });
            } catch (mErr) {
                console.error('Error fetching merit status in getOverallConcessions:', mErr.message);
            }
        }

        // 5. Return students with revised fees, standard fees, and merit status attached
        const results = students.map(s => {
            const admKey = String(s.admission_number || '').trim();
            const merits = meritMap[admKey] || meritMap[String(s.id)] || [];
            return {
                id: s.id,
                admission_number: s.admission_number,
                pin_no: s.pin_no || '-',
                student_name: s.student_name,
                college: s.college,
                course: s.course,
                branch: s.branch,
                batch: s.batch,
                current_year: s.current_year,
                current_semester: s.current_semester,
                stud_type: s.stud_type || 'Regular',
                student_status: s.student_status,
                revisedFees: concessionMap[s.admission_number] || [],
                standardFees: standardFeesMap[s.admission_number] || [],
                meritStatusRecords: merits,
                merit_status: merits
            };
        });

        res.json(results);
    } catch (error) {
        console.error('Error fetching overall concessions:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

// @desc    Assign or Update a revised fee (concession) for a student
// @route   POST /api/overall-concessions
const saveOverallConcession = async (req, res) => {
    const { 
        admissionNumber, 
        pinNo, 
        studentName, 
        college,
        course, 
        branch, 
        batch, 
        category,
        feeHeadId, 
        studentYear, 
        semester, 
        amount,
        revisedAmount,
        concessionType,
        remarks
    } = req.body;

    const concessionAmount = amount ?? revisedAmount;
    if (!admissionNumber || !feeHeadId || !studentYear || concessionAmount === undefined) {
        return res.status(400).json({ message: 'Missing required fields' });
    }

    try {
        const sYear = Number(studentYear);
        const sem = normalizeSemester(semester);
        const numericAmount = Number(concessionAmount);

        // Fetch student's actual parameters from SQL database to resolve any misconfigurations
        const [studentRows] = await db.query(
            'SELECT college, course, branch, batch, stud_type, student_name, pin_no, student_status FROM students WHERE admission_number = ?',
            [admissionNumber]
        );
        const sqlStudent = studentRows[0];
        if (sqlStudent && sqlStudent.student_status && /cancel/i.test(sqlStudent.student_status)) {
            return res.status(400).json({ message: 'Cannot save concession: Student admission is cancelled' });
        }
        const resolvedCollege = sqlStudent?.college || college;
        const resolvedCourse = sqlStudent?.course || course;
        const resolvedBranch = sqlStudent?.branch || branch;
        const resolvedBatch = sqlStudent?.batch || batch;
        const resolvedCategory = sqlStudent?.stud_type || category || 'Regular';
        const resolvedStudentName = sqlStudent?.student_name || studentName;
        const resolvedPinNo = sqlStudent?.pin_no || pinNo || '-';

        const feeHead = await FeeHead.findById(feeHeadId).lean();
        const feeHeadCode = feeHead ? feeHead.code : '';

        const storedEntry = formatConcessionEntry({
            feeHeadId,
            feeHeadCode,
            studentYear: sYear,
            semester: sem,
            amount: numericAmount,
            concessionType,
            remarks
        });

        const validation = await validateRevisedEntriesAgainstStructures({
            entries: [storedEntry],
            college: resolvedCollege,
            course: resolvedCourse,
            branch: resolvedBranch,
            batch: resolvedBatch,
            category: resolvedCategory,
            admissionNumber
        });
        if (!validation.ok) {
            return res.status(400).json({ message: validation.message, warnings: validation.warnings });
        }

        // 1. Fetch existing approved request from MongoDB
        let approvedRequest = await OverallConcessionRequest.findOne({
            admissionNumber,
            status: 'APPROVED'
        }).sort({ updatedAt: -1, createdAt: -1 });

        let revisedFees = [];
        if (approvedRequest) {
            revisedFees = approvedRequest.concessions || [];
        }

        // 2. Update or insert concession in the array
        const existingIndex = revisedFees.findIndex(f => 
            String(f.feeHeadId) === String(feeHeadId) && 
            Number(f.studentYear) === sYear && 
            normalizeSemester(f.semester) === sem
        );

        if (existingIndex > -1) {
            revisedFees[existingIndex] = storedEntry;
        } else {
            revisedFees.push(storedEntry);
        }

        // 3. Upsert in MongoDB OverallConcessionRequest table
        if (approvedRequest) {
            approvedRequest.concessions = revisedFees;
            approvedRequest.studentName = resolvedStudentName || approvedRequest.studentName;
            approvedRequest.pinNo       = resolvedPinNo || approvedRequest.pinNo;
            approvedRequest.college     = resolvedCollege || approvedRequest.college;
            approvedRequest.course      = resolvedCourse || approvedRequest.course;
            approvedRequest.branch      = resolvedBranch || approvedRequest.branch;
            approvedRequest.batch       = resolvedBatch || approvedRequest.batch;
            approvedRequest.category    = resolvedCategory || approvedRequest.category;
            approvedRequest.approvedBy  = req.user?.username || approvedRequest.approvedBy || 'system';
            approvedRequest.approvedByName = req.user?.name || approvedRequest.approvedByName || 'System';
            await approvedRequest.save();
        } else {
            approvedRequest = await OverallConcessionRequest.create({
                admissionNumber,
                pinNo:           resolvedPinNo || '-',
                studentName:     resolvedStudentName || '',
                college:         resolvedCollege || '',
                course:          resolvedCourse || '',
                branch:          resolvedBranch || '',
                batch:           resolvedBatch || '',
                category:        resolvedCategory || 'Regular',
                concessions:     revisedFees,
                status:          'APPROVED',
                requestedBy:     req.user?.username || 'system',
                requestedByName: req.user?.name || 'System',
                approvedBy:      req.user?.username || 'system',
                approvedByName:  req.user?.name || 'System'
            });
        }

        const concessionId = approvedRequest._id.toString();

        // 4. Propagate to MongoDB StudentFee collection immediately (only if standard fees already exist for this student and batch)
        const standardFeesApplied = await StudentFee.exists({
            studentId: admissionNumber,
            academicYear: resolvedBatch,
            $or: [{ remarks: { $exists: false } }, { remarks: null }, { remarks: '' }]
        });

        if (standardFeesApplied) {
            const standardFee = await FeeStructure.findOne({
                feeHead: feeHeadId,
                college: resolvedCollege,
                course: resolvedCourse,
                branch: resolvedBranch,
                batch: resolvedBatch,
                category: resolvedCategory,
                studentYear: sYear,
                semester: sem
            }).lean();

            const isTermsDivided = standardFee ? standardFee.isTermsDivided : false;
            const targetAmt = resolveStudentFeeAmount(standardFee ? standardFee.amount : 0, storedEntry);

            await StudentFee.findOneAndUpdate(
                {
                    studentId: admissionNumber,
                    feeHead: feeHeadId,
                    academicYear: resolvedBatch,
                    studentYear: sYear,
                    semester: sem
                },
                {
                    $set: {
                        studentName: resolvedStudentName,
                        college: resolvedCollege || 'ANY',
                        course: resolvedCourse,
                        branch: resolvedBranch,
                        amount: targetAmt,
                        semester: sem,
                        batch: resolvedBatch,
                        stud_type: resolvedCategory,
                        isScholarshipApplicable: false,
                        isTermsDivided: isTermsDivided || false,
                        remarks: storedEntry.remarks || undefined
                    }
                },
                { upsert: true, new: true }
            );

            await applyRevisedConcessionTransactions({
                admissionNumber,
                studentName: resolvedStudentName,
                college: resolvedCollege,
                course: resolvedCourse,
                branch: resolvedBranch,
                batch: resolvedBatch,
                category: resolvedCategory,
                entries: [storedEntry],
                collectedBy: req.user?.username || 'system',
                collectedByName: req.user?.name || 'System'
            });
        }

        res.status(201).json({
            message: 'Revised fee saved successfully',
            concession: {
                id: `${concessionId}_new`,
                admissionNumber,
                ...storedEntry
            }
        });
    } catch (error) {
        console.error('Error saving overall concession:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

// @desc    Delete a revised fee (restore standard fees)
// @route   DELETE /api/overall-concessions/:id
const deleteOverallConcession = async (req, res) => {
    try {
        const { id } = req.params;

        // 1. Fetch details first so we can remove corresponding MongoDB records
        const request = await OverallConcessionRequest.findById(id);
        if (!request) {
            return res.status(404).json({ message: 'Concession not found' });
        }

        // 2. Delete from MongoDB
        await OverallConcessionRequest.findByIdAndDelete(id);

        // 3. Parse list of concessions and restore standard fee amounts in MongoDB
        const fees = request.concessions || [];

        await cancelDeclarationConcessionTransactions({
            admissionNumber: request.admissionNumber,
            entries: fees,
            collectedBy: req.user?.username || 'system',
            collectedByName: req.user?.name || 'System'
        });

        const standardFeesApplied = await StudentFee.exists({
            studentId: request.admissionNumber,
            academicYear: request.batch,
            $or: [{ remarks: { $exists: false } }, { remarks: null }, { remarks: '' }]
        });

        let syncResult = null;
        if (standardFeesApplied && Array.isArray(fees) && fees.length > 0) {
            const [students] = await db.query(
                `SELECT admission_number, student_name, college, course, branch, batch, current_year, current_semester, stud_type
                 FROM students WHERE admission_number = ?`,
                [request.admissionNumber]
            );
            if (students.length > 0) {
                syncResult = await syncStandardFees(students[0], request.admissionNumber);
            }
        }

        console.log(`Restored standard fees after concession delete. Sync result:`, syncResult);

        res.json({ message: 'Concession removed and standard fees restored' });
    } catch (error) {
        console.error('Error deleting overall concession:', error);
        res.status(500).json({ message: 'Server Error' });
    }
};

// ── Shared helper: save concessions for ONE student inside a given connection/transaction ──
const _saveStudentConcessions = async ({
    admissionNumber, pinNo, studentName, college, course, branch, batch,
    category, concessions, feeHeads, codeMap, user, merge = false
}) => {
    // Fetch student's actual parameters from SQL database to resolve any misconfigurations
    let resolvedCollege = college;
    let resolvedCourse = course;
    let resolvedBranch = branch;
    let resolvedBatch = batch;
    let resolvedCategory = category || 'Regular';
    let resolvedStudentName = studentName;
    let resolvedPinNo = pinNo;

    try {
        const [studentRows] = await db.query(
            'SELECT college, course, branch, batch, stud_type, student_name, pin_no FROM students WHERE admission_number = ?',
            [admissionNumber]
        );
        if (studentRows && studentRows.length > 0) {
            const sqlStudent = studentRows[0];
            resolvedCollege = sqlStudent.college || college;
            resolvedCourse = sqlStudent.course || course;
            resolvedBranch = sqlStudent.branch || branch;
            resolvedBatch = sqlStudent.batch || batch;
            resolvedCategory = sqlStudent.stud_type || category || 'Regular';
            resolvedStudentName = sqlStudent.student_name || studentName;
            resolvedPinNo = sqlStudent.pin_no || pinNo;
        }
    } catch (err) {
        console.error('[ConcessionSync] Error fetching student SQL fallback in _saveStudentConcessions:', err);
    }

    // Normalize one entry. For REVISED type, amount=0 means "student pays ₹0" (full waiver).
    // We keep amount=0 in the stored entry so that applyRevisedConcessionTransactions
    // correctly computes concessionCredit = structureAmount - 0 = full structure amount.
    const normalizeIncomingEntry = async (c) => {
        const sem = normalizeSemester(c.semester);
        const resolvedId = resolveFeeHeadId(c, codeMap);
        const resolvedFh = feeHeads.find(fh => fh._id.toString() === resolvedId);
        const amount = getConcessionAmount(c);

        return formatConcessionEntry({
            feeHeadId: resolvedId,
            feeHeadCode: resolvedFh ? resolvedFh.code : (c.feeHeadCode || ''),
            studentYear: Number(c.studentYear),
            semester: sem,
            amount,
            concessionType: c.concessionType,
            remarks: c.remarks
        });
    };

    const updatedConcessions = await Promise.all(concessions.map(normalizeIncomingEntry));

    let approvedRequest = await OverallConcessionRequest.findOne({
        admissionNumber,
        status: 'APPROVED'
    }).sort({ updatedAt: -1, createdAt: -1 });

    let previousFees = approvedRequest ? approvedRequest.concessions || [] : [];

    let finalConcessions = updatedConcessions;
    let removedRevised = [];

    if (merge && previousFees.length > 0) {
        // Merge: incoming entries override matching keys (feeHeadId + studentYear + semester),
        // while preserving existing concessions for other fee heads / years / semesters.
        const mergedMap = {};
        previousFees.forEach(e => {
            const resolvedId = resolveFeeHeadId(e, codeMap) || String(e.feeHeadId || '');
            const resolvedFh = feeHeads.find(fh => fh._id.toString() === resolvedId);
            const normalizedExisting = formatConcessionEntry({
                feeHeadId:      resolvedId,
                feeHeadCode:    resolvedFh ? resolvedFh.code : (e.feeHeadCode || ''),
                studentYear:    Number(e.studentYear),
                semester:       normalizeSemester(e.semester),
                amount:         e.amount,
                concessionType: e.concessionType,
                remarks:        e.remarks
            });
            const key = `${normalizedExisting.feeHeadId}_${Number(normalizedExisting.studentYear)}_${normalizeSemester(normalizedExisting.semester) ?? 'null'}`;
            mergedMap[key] = normalizedExisting;
        });
        updatedConcessions.forEach(c => {
            const key = `${c.feeHeadId}_${Number(c.studentYear)}_${normalizeSemester(c.semester) ?? 'null'}`;
            mergedMap[key] = c;
        });
        finalConcessions = Object.values(mergedMap);
        // Under merge mode, non-targeted fee heads are preserved and never cancelled
        removedRevised = [];
    } else {
        const nextKeys = new Set(
            updatedConcessions
                .map(e => `${e.feeHeadId}_${Number(e.studentYear)}_${normalizeSemester(e.semester) ?? 'null'}`)
        );
        removedRevised = previousFees.filter(e => {
            const key = `${e.feeHeadId}_${Number(e.studentYear)}_${normalizeSemester(e.semester) ?? 'null'}`;
            return !nextKeys.has(key);
        });
    }

    const validation = await validateRevisedEntriesAgainstStructures({
        entries: finalConcessions,
        college: resolvedCollege,
        course: resolvedCourse,
        branch: resolvedBranch,
        batch: resolvedBatch,
        category: resolvedCategory,
        admissionNumber,
        codeMap
    });
    if (!validation.ok) {
        return { ok: false, message: validation.message, warnings: validation.warnings };
    }

    if (finalConcessions.length === 0) {
        if (approvedRequest) {
            await OverallConcessionRequest.deleteMany({
                admissionNumber,
                status: 'APPROVED'
            });
        }
    } else {
        if (approvedRequest) {
            approvedRequest.concessions = finalConcessions;
            approvedRequest.studentName = resolvedStudentName || approvedRequest.studentName;
            approvedRequest.pinNo       = resolvedPinNo || approvedRequest.pinNo;
            approvedRequest.college     = resolvedCollege || approvedRequest.college;
            approvedRequest.course      = resolvedCourse || approvedRequest.course;
            approvedRequest.branch      = resolvedBranch || approvedRequest.branch;
            approvedRequest.batch       = resolvedBatch || approvedRequest.batch;
            approvedRequest.category    = resolvedCategory || approvedRequest.category;
            approvedRequest.approvedBy  = user?.username || approvedRequest.approvedBy || 'system';
            approvedRequest.approvedByName = user?.name || approvedRequest.approvedByName || 'System';
            await approvedRequest.save();

            // Clean up any stray duplicate APPROVED records for this student
            await OverallConcessionRequest.deleteMany({
                admissionNumber,
                status: 'APPROVED',
                _id: { $ne: approvedRequest._id }
            });
        } else {
            await OverallConcessionRequest.create({
                admissionNumber,
                pinNo:           resolvedPinNo || '-',
                studentName:     resolvedStudentName || '',
                college:         resolvedCollege || '',
                course:          resolvedCourse || '',
                branch:          resolvedBranch || '',
                batch:           resolvedBatch || '',
                category:        resolvedCategory || 'Regular',
                concessions:     finalConcessions,
                status:          'APPROVED',
                requestedBy:     user?.username || 'system',
                requestedByName: user?.name || 'System',
                approvedBy:      user?.username || 'system',
                approvedByName:  user?.name || 'System'
            });
        }
    }

    if (removedRevised.length > 0 || (!merge && concessions.length === 0)) {
        await cancelDeclarationConcessionTransactions({
            admissionNumber,
            entries: concessions.length === 0 ? previousFees : removedRevised,
            collectedBy: user?.username || 'system',
            collectedByName: user?.name || 'System',
            codeMap
        });
    }

    const standardFeesApplied = await StudentFee.exists({
        studentId: admissionNumber,
        academicYear: batch,
        $or: [{ remarks: { $exists: false } }, { remarks: null }, { remarks: '' }]
    });

    if (standardFeesApplied) {
        const [students] = await db.query(
            `SELECT admission_number, student_name, college, course, branch, batch, current_year, current_semester, stud_type
             FROM students WHERE admission_number = ?`,
            [admissionNumber]
        );
        if (students.length > 0) {
            // Pass pre-loaded feeHeads to avoid re-fetching inside syncStandardFees.
            // syncStandardFees internally calls applyRevisedConcessionTransactions,
            // so no separate call needed here.
            await syncStandardFees(students[0], admissionNumber, feeHeads);
        }
    }

    return { ok: true, updatedConcessions: finalConcessions };
};

// @desc    Bulk Assign, Update or Delete revised fees (concessions) for a student
// @route   POST /api/overall-concessions/bulk
const bulkSaveOverallConcessions = async (req, res) => {
    const { 
        admissionNumber, pinNo, studentName, college, course, branch, batch,
        category, concessions, merge = false
    } = req.body;

    if (!admissionNumber || !Array.isArray(concessions)) {
        return res.status(400).json({ message: 'Missing required fields' });
    }

    try {
        const feeHeads = await FeeHead.find({}).lean();
        const { codeMap } = buildFeeHeadMaps(feeHeads);

        const result = await _saveStudentConcessions({
            admissionNumber, pinNo, studentName, college, course,
            branch, batch, category, concessions, feeHeads, codeMap, user: req.user,
            merge
        });

        if (!result.ok) {
            return res.status(400).json({ message: result.message, warnings: result.warnings });
        }

        const approvedRequest = await OverallConcessionRequest.findOne({
            admissionNumber,
            status: 'APPROVED'
        }).sort({ updatedAt: -1, createdAt: -1 }).lean();

        const responseConcessions = approvedRequest
            ? (approvedRequest.concessions || []).map((c, idx) => ({
                id: `${approvedRequest._id.toString()}_${idx}`,
                ...mapStoredEntryForResponse(c, feeHeads, codeMap)
            }))
            : [];

        res.json({ message: 'Revised fees updated successfully', revisedFees: responseConcessions });

    } catch (error) {
        console.error('Error performing bulk concession update:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

// @desc    Bulk save concessions for MULTIPLE students at once
//          Superadmin saves directly as APPROVED; all other roles store a single BULK PENDING request.
// @route   POST /api/overall-concessions/bulk-multi
const bulkSaveMultipleStudents = async (req, res) => {
    const { students, remarks } = req.body;
    if (!Array.isArray(students) || students.length === 0) {
        return res.status(400).json({ message: 'No students provided' });
    }

    try {
        const feeHeads = await FeeHead.find({}).lean();
        const { codeMap } = buildFeeHeadMaps(feeHeads);
        const isSuperAdmin = String(req.user?.role || '').trim().toLowerCase() === 'superadmin';

        if (isSuperAdmin) {
            const errors = [];
            let saved = 0;

            // Process in parallel batches of 5 to avoid overwhelming the DB
            // while still being much faster than pure serial execution.
            const CONCURRENCY = 5;
            for (let i = 0; i < students.length; i += CONCURRENCY) {
                const batch = students.slice(i, i + CONCURRENCY);
                const results = await Promise.allSettled(
                    batch.map(async (s) => {
                        if (!s.admissionNumber || !Array.isArray(s.concessions)) {
                            return { ok: false, admissionNumber: s.admissionNumber || '?', message: 'Missing required fields' };
                        }
                        const result = await _saveStudentConcessions({
                            admissionNumber: s.admissionNumber,
                            pinNo: s.pinNo,
                            studentName: s.studentName,
                            college: s.college,
                            course: s.course,
                            branch: s.branch,
                            batch: s.batch,
                            category: s.category,
                            concessions: s.concessions,
                            feeHeads, codeMap, user: req.user,
                            merge: true // Prevent bulk updates from overwriting or cancelling other fee heads
                        });
                        return { ...result, admissionNumber: s.admissionNumber };
                    })
                );

                for (const outcome of results) {
                    if (outcome.status === 'rejected') {
                        const err = outcome.reason;
                        errors.push({ admissionNumber: '?', message: err?.message || String(err) });
                    } else {
                        const r = outcome.value;
                        if (!r.ok) {
                            errors.push({ admissionNumber: r.admissionNumber, message: r.message });
                        } else {
                            saved++;
                        }
                    }
                }
            }

            return res.json({
                message: `Saved ${saved} of ${students.length} students`,
                saved,
                total: students.length,
                errors,
                isRequest: false
            });
        }

        // Non-superadmin: validate all students and store as ONE single BULK PENDING request
        const isBatchRestricted = Boolean(req.user?.bulkLoadBatchRestricted);
        const allowedBatchSet = new Set(Array.isArray(req.user?.batches) ? req.user.batches.filter(Boolean) : []);
        if (isBatchRestricted && allowedBatchSet.size === 0) {
            return res.status(403).json({ message: 'No batches assigned to your account for Bulk Load.' });
        }

        const admList = [...new Set(students.map(s => String(s.admissionNumber || '').trim()).filter(Boolean))];
        const sqlStudentMap = {};
        if (admList.length > 0) {
            const [sqlRows] = await db.query(
                `SELECT admission_number, student_name, pin_no, college, course, branch, batch, stud_type, student_status
                 FROM students WHERE admission_number IN (?)`,
                [admList]
            );
            sqlRows.forEach(row => {
                sqlStudentMap[String(row.admission_number).trim()] = row;
            });
        }

        const errors = [];
        const validStudents = [];

        for (const s of students) {
            const adm = String(s.admissionNumber || '').trim();
            if (!adm || !Array.isArray(s.concessions) || s.concessions.length === 0) {
                errors.push({ admissionNumber: adm || '?', message: 'Missing required fields' });
                continue;
            }

            const sqlSt = sqlStudentMap[adm];
            if (!sqlSt) {
                errors.push({ admissionNumber: adm, message: 'Student not found' });
                continue;
            }
            if (sqlSt.student_status && /cancel/i.test(sqlSt.student_status)) {
                errors.push({ admissionNumber: adm, message: 'Student admission is cancelled' });
                continue;
            }

            const resolvedCollege = sqlSt.college || s.college || '';
            const resolvedCourse = sqlSt.course || s.course || '';
            const resolvedBranch = sqlSt.branch || s.branch || '';
            const resolvedBatch = sqlSt.batch || s.batch || '';

            if (isBatchRestricted && !allowedBatchSet.has(resolvedBatch)) {
                errors.push({ admissionNumber: adm, message: `Batch "${resolvedBatch}" is not allowed for your account` });
                continue;
            }
            const resolvedCategory = (sqlSt.stud_type && String(sqlSt.stud_type).trim()) || s.category || 'Regular';
            const resolvedName = sqlSt.student_name || s.studentName || '';
            const resolvedPin = sqlSt.pin_no || s.pinNo || '-';

            const normalizedConcessions = s.concessions.map(c => {
                const sem = normalizeSemester(c.semester);
                const resolvedId = resolveFeeHeadId(c, codeMap);
                const resolvedFh = feeHeads.find(fh => fh._id.toString() === resolvedId);
                return formatConcessionEntry({
                    feeHeadId: resolvedId,
                    feeHeadCode: resolvedFh ? resolvedFh.code : (c.feeHeadCode || ''),
                    studentYear: Number(c.studentYear),
                    semester: sem,
                    amount: getConcessionAmount(c),
                    concessionType: c.concessionType,
                    remarks: c.remarks
                });
            }).filter(e => e.feeHeadId && e.studentYear);

            if (normalizedConcessions.length === 0) {
                errors.push({ admissionNumber: adm, message: 'No valid concession entries' });
                continue;
            }

            const validation = await validateRevisedEntriesAgainstStructures({
                entries: normalizedConcessions,
                college: resolvedCollege,
                course: resolvedCourse,
                branch: resolvedBranch,
                batch: resolvedBatch,
                category: resolvedCategory,
                admissionNumber: adm,
                codeMap
            });
            if (!validation.ok) {
                errors.push({ admissionNumber: adm, message: validation.message });
                continue;
            }

            validStudents.push({
                admissionNumber: adm,
                studentName: resolvedName,
                pinNo: resolvedPin,
                college: resolvedCollege,
                course: resolvedCourse,
                branch: resolvedBranch,
                batch: resolvedBatch,
                category: resolvedCategory,
                concessions: normalizedConcessions
            });
        }

        if (validStudents.length === 0) {
            return res.status(400).json({
                message: errors[0]?.message || 'No valid concession entries to submit.',
                errors
            });
        }

        const first = validStudents[0];
        const uniqueBranches = [...new Set(validStudents.map(v => v.branch).filter(Boolean))];
        const newRequest = await OverallConcessionRequest.create({
            requestType: 'BULK',
            admissionNumber: '',
            studentName: `Bulk Request (${validStudents.length} Students)`,
            pinNo: '-',
            college: first.college,
            course: first.course,
            branch: uniqueBranches.length === 1 ? uniqueBranches[0] : (first.branch || 'Multiple'),
            batch: first.batch,
            category: 'BULK',
            concessions: [],
            students: validStudents,
            remarks: String(remarks || '').trim(),
            status: 'PENDING',
            requestedBy: req.user?.username || 'Unknown',
            requestedByName: req.user?.name || ''
        });

        return res.status(201).json({
            message: `Bulk concession request submitted for approval (${validStudents.length} of ${students.length} students).`,
            saved: validStudents.length,
            total: students.length,
            errors,
            isRequest: true,
            request: newRequest
        });

    } catch (error) {
        console.error('Error performing bulk-multi concession update:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

// ---------------------------------------------------------------------------
// REQUEST WORKFLOW
// ---------------------------------------------------------------------------

// @desc    Submit a concession request for approval
// @route   POST /api/overall-concessions/request
const submitConcessionRequest = async (req, res) => {
    const {
        admissionNumber, pinNo, studentName,
        college, course, branch, batch, category,
        remarks,
        concessions // [{ feeHeadId, feeHeadCode, studentYear, semester, amount, concessionType }]
    } = req.body;

    if (!admissionNumber || !Array.isArray(concessions) || concessions.length === 0) {
        return res.status(400).json({ message: 'admissionNumber and at least one concession entry are required.' });
    }

    try {
        // Resolve student quota from SQL (stud_type). Request.category stores this quota.
        const [studentRows] = await db.query(
            `SELECT admission_number, student_name, pin_no, college, course, branch, batch, stud_type, student_status
             FROM students WHERE admission_number = ?`,
            [admissionNumber]
        );
        const student = studentRows[0];
        if (!student) {
            return res.status(404).json({ message: 'Student not found' });
        }
        if (student.student_status && /cancel/i.test(student.student_status)) {
            return res.status(400).json({ message: 'Cannot submit concession request: Student admission is cancelled' });
        }

        const studentQuota = (student.stud_type && String(student.stud_type).trim()) || category || 'Regular';
        const snapCollege = student.college || college || '';
        const snapCourse = student.course || course || '';
        const snapBranch = student.branch || branch || '';
        const snapBatch = student.batch || batch || '';
        const snapName = student.student_name || studentName || '';
        const snapPin = student.pin_no || pinNo || '-';

        const feeHeads = await FeeHead.find({}).lean();
        const { codeMap } = buildFeeHeadMaps(feeHeads);

        // Normalize incoming entries.
        // For REVISED type, amount=0 means "student pays ₹0" (full waiver) — keep as-is.
        // applyRevisedConcessionTransactions will compute the credit as structureAmount - 0.
        const normalizedEntries = concessions.map(c => {
            const sem = normalizeSemester(c.semester);
            const resolvedId = resolveFeeHeadId(c, codeMap);
            const resolvedFh = feeHeads.find(fh => fh._id.toString() === resolvedId);
            const cType = String(c.concessionType || 'CONCESSION').trim().toUpperCase() === 'REVISED' ? 'REVISED' : 'CONCESSION';
            const amount = getConcessionAmount(c);

            return {
                feeHeadId:      resolvedId,
                feeHeadCode:    resolvedFh ? resolvedFh.code : (c.feeHeadCode || ''),
                studentYear:    Number(c.studentYear),
                semester:       sem,
                amount,
                concessionType: cType,
                remarks:        c.remarks || ''
            };
        });

        // Find existing APPROVED request for this student
        const approvedRequest = await OverallConcessionRequest.findOne({
            admissionNumber,
            status: 'APPROVED'
        }).sort({ updatedAt: -1, createdAt: -1 });

        // Check if incoming entries are identical in amounts and fee heads to the approved request
        if (approvedRequest && Array.isArray(approvedRequest.concessions) && approvedRequest.concessions.length > 0) {
            const approvedMap = new Map();
            approvedRequest.concessions.forEach(c => {
                const key = `${c.feeHeadId}_${c.studentYear}_${c.semester ?? 'null'}`;
                approvedMap.set(key, {
                    amount: Number(c.amount ?? c.revisedAmount ?? 0),
                    concessionType: String(c.concessionType || 'CONCESSION').toUpperCase(),
                    remarks: c.remarks || ''
                });
            });

            const incomingMap = new Map();
            normalizedEntries.forEach(c => {
                const key = `${c.feeHeadId}_${c.studentYear}_${c.semester ?? 'null'}`;
                incomingMap.set(key, {
                    amount: Number(c.amount ?? 0),
                    concessionType: String(c.concessionType || 'CONCESSION').toUpperCase(),
                    remarks: c.remarks || ''
                });
            });

            let sameHeadsAndYears = approvedMap.size === incomingMap.size;
            let amountsIdentical = sameHeadsAndYears;

            if (sameHeadsAndYears) {
                for (const [key, inc] of incomingMap.entries()) {
                    const app = approvedMap.get(key);
                    if (!app || app.amount !== inc.amount || app.concessionType !== inc.concessionType) {
                        amountsIdentical = false;
                        break;
                    }
                }
            }

            // If amounts and components are 100% identical, do NOT create a new pending request.
            // Directly update the remarks and student snapshot on the approved request.
            if (amountsIdentical) {
                approvedRequest.concessions = approvedRequest.concessions.map(c => {
                    const key = `${c.feeHeadId}_${c.studentYear}_${c.semester ?? 'null'}`;
                    const inc = incomingMap.get(key);
                    if (inc && inc.remarks !== undefined) {
                        c.remarks = inc.remarks;
                    }
                    return c;
                });
                if (remarks) approvedRequest.remarks = remarks;
                approvedRequest.studentName = snapName || approvedRequest.studentName;
                approvedRequest.pinNo       = snapPin || approvedRequest.pinNo;
                approvedRequest.college     = snapCollege || approvedRequest.college;
                approvedRequest.course      = snapCourse || approvedRequest.course;
                approvedRequest.branch      = snapBranch || approvedRequest.branch;
                approvedRequest.batch       = snapBatch || approvedRequest.batch;
                approvedRequest.category    = studentQuota;
                await approvedRequest.save();

                return res.status(200).json({
                    message: 'Remarks updated directly on approved concession (amounts were unchanged).',
                    request: approvedRequest,
                    remarksOnly: true
                });
            }

            // Check if any already-approved entry was modified
            let hasModifiedApproved = false;
            for (const [key, inc] of incomingMap.entries()) {
                const app = approvedMap.get(key);
                if (app && (app.amount !== inc.amount || app.concessionType !== inc.concessionType)) {
                    hasModifiedApproved = true;
                    break;
                }
            }

            if (hasModifiedApproved) {
                const role = String(req.user?.role || '').trim().toLowerCase();
                const perms = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
                const isApproverOrSuperadmin =
                    role === 'superadmin' ||
                    role === 'admin' ||
                    perms.includes('overall_concession_requests_write') ||
                    perms.includes('overall_concession_requests');

                if (!isApproverOrSuperadmin) {
                    return res.status(403).json({
                        message: 'Only Superadmin or Concession Approvers can edit an approved concession.'
                    });
                }

                const approvedOnlyUpdates = normalizedEntries.filter(c => {
                    const key = `${c.feeHeadId}_${c.studentYear}_${c.semester ?? 'null'}`;
                    return approvedMap.has(key);
                });
                const newUnapprovedEntries = normalizedEntries.filter(c => {
                    const key = `${c.feeHeadId}_${c.studentYear}_${c.semester ?? 'null'}`;
                    return !approvedMap.has(key);
                });

                const syncRes = await _saveStudentConcessions({
                    admissionNumber,
                    pinNo: snapPin,
                    studentName: snapName,
                    college: snapCollege,
                    course: snapCourse,
                    branch: snapBranch,
                    batch: snapBatch,
                    category: studentQuota,
                    concessions: approvedOnlyUpdates,
                    feeHeads,
                    codeMap,
                    user: req.user,
                    merge: true
                });
                if (!syncRes.ok) {
                    return res.status(400).json({ message: syncRes.message, warnings: syncRes.warnings });
                }

                if (newUnapprovedEntries.length === 0) {
                    const refreshedApproved = await OverallConcessionRequest.findOne({
                        admissionNumber,
                        status: 'APPROVED'
                    }).sort({ updatedAt: -1, createdAt: -1 });
                    return res.status(200).json({
                        message: 'Approved concession updated and transactions synced.',
                        request: refreshedApproved || approvedRequest,
                        approvedUpdated: true
                    });
                }
            }
        }

        // Find existing PENDING request for this student
        let existingRequest = await OverallConcessionRequest.findOne({
            admissionNumber,
            status: 'PENDING'
        });

        if (existingRequest) {
            // Merge: same feeHeadId + studentYear combo replaces, new combos are added
            const mergedMap = {};
            existingRequest.concessions.forEach(e => {
                mergedMap[`${e.feeHeadId}_${e.studentYear}_${e.semester ?? 'null'}`] = e;
            });
            normalizedEntries.forEach(e => {
                mergedMap[`${e.feeHeadId}_${e.studentYear}_${e.semester ?? 'null'}`] = e;
            });
            existingRequest.concessions = Object.values(mergedMap);
            if (remarks) existingRequest.remarks = remarks;
            existingRequest.requestedBy = req.user?.username || 'Unknown';
            existingRequest.requestedByName = req.user?.name || '';
            // Refresh student snapshot — category = student quota
            existingRequest.studentName = snapName || existingRequest.studentName;
            existingRequest.pinNo       = snapPin || existingRequest.pinNo;
            existingRequest.college     = snapCollege || existingRequest.college;
            existingRequest.course      = snapCourse || existingRequest.course;
            existingRequest.branch      = snapBranch || existingRequest.branch;
            existingRequest.batch       = snapBatch || existingRequest.batch;
            existingRequest.category    = studentQuota;
            await existingRequest.save();
            return res.status(200).json({ message: 'Pending request updated with new entries.', request: existingRequest });
        }

        // No existing pending request — create fresh
        const newRequest = await OverallConcessionRequest.create({
            admissionNumber,
            pinNo:           snapPin,
            studentName:     snapName,
            college:         snapCollege,
            course:          snapCourse,
            branch:          snapBranch,
            batch:           snapBatch,
            category:        studentQuota,
            concessions:     normalizedEntries,
            remarks:         remarks || '',
            status:          'PENDING',
            requestedBy:     req.user?.username || 'Unknown',
            requestedByName: req.user?.name || ''
        });

        res.status(201).json({ message: 'Concession request submitted for approval.', request: newRequest });
    } catch (error) {
        console.error('Error submitting concession request:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

let lastCancelledSync = 0;
const syncAdmissionCancelledRequests = async () => {
    const now = Date.now();
    if (now - lastCancelledSync < 15000) return;
    lastCancelledSync = now;
    try {
        const [cancelledRows] = await db.query("SELECT admission_number FROM students WHERE LOWER(student_status) LIKE '%cancel%'");
        const cancelledAdms = cancelledRows.map(r => r.admission_number).filter(Boolean);
        if (cancelledAdms.length > 0) {
            await OverallConcessionRequest.updateMany(
                { admissionNumber: { $in: cancelledAdms }, status: { $ne: 'CANCELLED' } },
                { $set: { status: 'CANCELLED' } }
            );
        }
    } catch (err) {
        console.error('Error syncing admission cancelled requests:', err.message);
    }
};

// @desc    List all concession requests (admin/superadmin only)
// @route   GET /api/overall-concessions/requests
const getConcessionRequests = async (req, res) => {
    try {
        await syncAdmissionCancelledRequests();

        const { status, college, collegeId, college_id, course, courseId, course_id, branch, batch, admissionNumber, search, category } = req.query;
        const mongoFilter = {};
        if (status) mongoFilter.status = status.toUpperCase();
        if (admissionNumber) {
            mongoFilter.$or = [
                { admissionNumber },
                { requestType: 'BULK', 'students.admissionNumber': admissionNumber }
            ];
        }

        const searchTerm = String(search || '').trim();
        const hasExplicitStudentFilters = !!(college || collegeId || college_id || course || courseId || course_id || branch || batch || category || searchTerm);

        const collegeResult = await collegeScope.resolveCollegeScope({
            user: req.user,
            college,
            collegeId: collegeId || college_id
        });
        if (!collegeResult.allowed) {
            return res.json([]);
        }

        const courseResult = await courseScope.resolveCourseScope({
            user: req.user,
            course,
            courseId: courseId || course_id,
            collegeIds: collegeResult.collegeIds
        });
        if (!courseResult.allowed) {
            return res.json([]);
        }

        const needsSqlScope = hasExplicitStudentFilters
            || collegeResult.collegeIds.length > 0
            || courseResult.courseIds.length > 0;

        let studentMap = {};

        if (needsSqlScope) {
            let sqlQuery = `SELECT admission_number, stud_type, college, course, branch, batch, student_name, pin_no, student_status
                            FROM students WHERE 1=1`;
            const params = [];

            if (collegeResult.collegeIds.length > 0) {
                sqlQuery += ` AND (college_id IN (${collegeResult.collegeIds.map(() => '?').join(',')}) OR college IN (${collegeResult.collegeNames.map(() => '?').join(',')}))`;
                params.push(...collegeResult.collegeIds, ...collegeResult.collegeNames);
            }

            if (courseResult.courseIds.length > 0) {
                sqlQuery += ` AND (course_id IN (${courseResult.courseIds.map(() => '?').join(',')}) OR course IN (${courseResult.courseNames.map(() => '?').join(',')}))`;
                params.push(...courseResult.courseIds, ...courseResult.courseNames);
            }

            if (branch) {
                sqlQuery += ` AND branch = ?`;
                params.push(branch);
            }
            if (batch) {
                sqlQuery += ` AND batch = ?`;
                params.push(batch);
            }
            if (category) {
                sqlQuery += ` AND stud_type = ?`;
                params.push(category);
            }
            if (searchTerm) {
                sqlQuery += ` AND (student_name LIKE ? OR admission_number LIKE ? OR pin_no LIKE ?)`;
                const searchPattern = `%${searchTerm}%`;
                params.push(searchPattern, searchPattern, searchPattern);
            }

            const [studentRows] = await db.query(sqlQuery, params);
            if (hasExplicitStudentFilters && studentRows.length === 0) {
                return res.json([]);
            }

            studentRows.forEach(s => {
                studentMap[s.admission_number] = s;
            });

            const scopedAdmissionNumbers = studentRows.map(s => s.admission_number);
            if (scopedAdmissionNumbers.length === 0) {
                return res.json([]);
            }

            if (admissionNumber) {
                if (!scopedAdmissionNumbers.includes(admissionNumber)) {
                    return res.json([]);
                }
            } else {
                mongoFilter.$or = [
                    { admissionNumber: { $in: scopedAdmissionNumbers } },
                    { requestType: 'BULK', 'students.admissionNumber': { $in: scopedAdmissionNumbers } }
                ];
            }
        }

        let mongoQuery = OverallConcessionRequest.find(mongoFilter).sort({ createdAt: -1 });
        if (req.query.limit) {
            mongoQuery = mongoQuery.limit(Number(req.query.limit));
        }
        const requests = await mongoQuery.lean();

        const feeHeads = await FeeHead.find({}).lean();
        const fhById = {};
        const fhByCode = {};
        feeHeads.forEach(fh => {
            fhById[fh._id.toString()] = fh;
            const code = String(fh.code || '').trim().toUpperCase();
            if (code) fhByCode[code] = fh;
        });

        const collectRequestAdmissionNos = (reqList) => {
            const set = new Set();
            reqList.forEach(r => {
                if (r.admissionNumber) set.add(r.admissionNumber);
                if (Array.isArray(r.students)) {
                    r.students.forEach(s => {
                        if (s?.admissionNumber) set.add(s.admissionNumber);
                    });
                }
            });
            return [...set];
        };

        if (Object.keys(studentMap).length === 0) {
            const admissionNos = collectRequestAdmissionNos(requests);
            if (admissionNos.length > 0) {
                const [studentRows] = await db.query(
                    `SELECT id, admission_number, stud_type, college, course, branch, batch, student_name, pin_no, student_status
                     FROM students WHERE admission_number IN (?)`,
                    [admissionNos]
                );
                studentRows.forEach(s => {
                    studentMap[s.admission_number] = s;
                });
            }
        }

        // Fetch merit statuses for these students (keyed by admission_number and student_id)
        const admissionNosForMerit = collectRequestAdmissionNos(requests);
        const meritMap = {};
        if (admissionNosForMerit.length > 0) {
            const meritQueryIds = [];
            admissionNosForMerit.forEach(adm => {
                meritQueryIds.push(adm);
                const st = studentMap[adm];
                if (st && st.id) meritQueryIds.push(st.id);
            });

            try {
                const [meritRows] = await db.query(
                    `SELECT student_id, student_year, merit_status, remarks
                     FROM student_merit_status
                     WHERE student_id IN (?)
                     ORDER BY student_year ASC`,
                    [meritQueryIds]
                );
                meritRows.forEach(m => {
                    const matchedStudent = Object.values(studentMap).find(
                        s => String(s.id) === String(m.student_id) || String(s.admission_number).trim() === String(m.student_id).trim()
                    );
                    const admKey = matchedStudent ? String(matchedStudent.admission_number).trim() : String(m.student_id).trim();
                    if (admKey) {
                        if (!meritMap[admKey]) meritMap[admKey] = [];
                        meritMap[admKey].push(m);
                    }
                });
            } catch (mErr) {
                console.error('Error fetching merit status:', mErr.message);
            }
        }

        const enrichConcessionList = (list = []) => list.map(c => {
            const codeKey = String(c.feeHeadCode || '').trim().toUpperCase();
            const byCode = codeKey ? fhByCode[codeKey] : null;
            const byId = fhById[String(c.feeHeadId || '')];
            const fh = byCode || byId;
            return {
                ...c,
                feeHeadId: fh ? fh._id.toString() : c.feeHeadId,
                feeHeadName: fh?.name || c.feeHeadCode || 'Unknown',
                feeHeadCode: fh?.code || c.feeHeadCode || ''
            };
        });

        const enriched = requests.map(r => {
            if (r.requestType === 'BULK') {
                const enrichedStudents = (r.students || []).map(st => {
                    const sqlSt = studentMap[st.admissionNumber];
                    const isCancelled = !!(sqlSt?.student_status && /cancel/i.test(sqlSt.student_status));
                    return {
                        ...st,
                        studentStatus: sqlSt?.student_status || '',
                        isAdmissionCancelled: isCancelled,
                        college: sqlSt?.college || st.college || r.college,
                        course: sqlSt?.course || st.course || r.course,
                        branch: sqlSt?.branch || st.branch || r.branch,
                        batch: sqlSt?.batch || st.batch || r.batch,
                        studentName: sqlSt?.student_name || st.studentName,
                        pinNo: sqlSt?.pin_no || st.pinNo,
                        studentQuota: sqlSt?.stud_type || st.category || '',
                        concessions: enrichConcessionList(st.concessions || [])
                    };
                });
                const totalEntries = enrichedStudents.reduce((acc, st) => acc + (st.concessions?.length || 0), 0);
                return {
                    ...r,
                    requestType: 'BULK',
                    studentName: r.studentName || `Bulk Request (${enrichedStudents.length} Students)`,
                    students: enrichedStudents,
                    totalEntries,
                    concessions: []
                };
            }

            const student = studentMap[r.admissionNumber];
            const isAdmissionCancelled = !!(student?.student_status && /cancel/i.test(student.student_status));
            const effectiveStatus = isAdmissionCancelled ? 'CANCELLED' : r.status;
            if (isAdmissionCancelled && r.status !== 'CANCELLED') {
                OverallConcessionRequest.updateOne({ _id: r._id }, { $set: { status: 'CANCELLED' } }).catch(() => {});
            }
            const admKey = String(r.admissionNumber || '').trim();
            const studentMerits = meritMap[admKey] || (student ? (meritMap[student.id] || []) : []);
            
            // Pick 1st available year status (Year 1 or 1st record when sorted by student_year ASC)
            const firstMeritRecord = studentMerits.find(m => Number(m.student_year) === 1) || studentMerits[0];
            const firstMeritStatus = firstMeritRecord ? firstMeritRecord.merit_status : '';

            return {
                ...r,
                requestType: r.requestType || 'SINGLE',
                status: effectiveStatus,
                studentStatus: student?.student_status || '',
                isAdmissionCancelled,
                college: student?.college || r.college,
                course: student?.course || r.course,
                branch: student?.branch || r.branch,
                batch: student?.batch || r.batch,
                studentName: student?.student_name || r.studentName,
                pinNo: student?.pin_no || r.pinNo,
                studentQuota: student?.stud_type || '',
                meritStatus: firstMeritStatus,
                meritStatusRecords: studentMerits,
                // Prefer feeHeadCode (business id) over feeHeadId (ObjectId) for display
                concessions: enrichConcessionList(r.concessions || [])
            };
        });

        // Attach admissions lead reference (lead_data.reference1) by admission number
        const admissionNosForRef = [...new Set(enriched.map(r => r.admissionNumber).filter(Boolean))];
        const referenceMap = {};
        if (admissionNosForRef.length > 0) {
            try {
                const [admRows] = await admissionsDb.query(
                    `SELECT admission_number,
                            COALESCE(
                                NULLIF(JSON_UNQUOTE(JSON_EXTRACT(lead_data, '$.reference1')), ''),
                                NULLIF(JSON_UNQUOTE(JSON_EXTRACT(lead_data, '$.dynamicFields.reference1')), ''),
                                NULLIF(JSON_UNQUOTE(JSON_EXTRACT(lead_data, '$.reference')), ''),
                                NULLIF(JSON_UNQUOTE(JSON_EXTRACT(lead_data, '$.referenceName')), '')
                            ) AS reference_name
                     FROM admissions
                     WHERE admission_number IN (?)`,
                    [admissionNosForRef]
                );
                admRows.forEach(row => {
                    if (row.admission_number) {
                        referenceMap[String(row.admission_number).trim()] = row.reference_name || '';
                    }
                });
            } catch (admErr) {
                console.error('Error fetching admissions references:', admErr.message);
            }
        }

        const withReference = enriched.map(r => ({
            ...r,
            referenceName: referenceMap[String(r.admissionNumber || '').trim()] || ''
        }));

        let finalRequests = withReference;
        if (status) {
            finalRequests = finalRequests.filter(r => String(r.status).toUpperCase() === status.toUpperCase());
        }

        res.json(finalRequests);
    } catch (error) {
        console.error('Error fetching concession requests:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

// @desc    Approve a concession request — writes to overall_concessions + syncs StudentFee
// @route   PUT /api/overall-concessions/requests/:id/approve
const approveConcessionRequest = async (req, res) => {
    try {
        const { concessionGivenBy } = req.body;
        const request = await OverallConcessionRequest.findById(req.params.id);
        if (!request) return res.status(404).json({ message: 'Request not found' });
        if (request.status !== 'PENDING') return res.status(400).json({ message: `Request is already ${request.status}` });

        // Handle BULK multi-student request approval
        if (request.requestType === 'BULK') {
            const bulkStudents = Array.isArray(request.students) ? request.students : [];
            if (bulkStudents.length === 0) {
                return res.status(400).json({ message: 'Bulk request has no student entries.' });
            }

            const feeHeads = await FeeHead.find({}).lean();
            const { codeMap } = buildFeeHeadMaps(feeHeads);

            const errors = [];
            let saved = 0;
            const CONCURRENCY = 5;

            for (let i = 0; i < bulkStudents.length; i += CONCURRENCY) {
                const chunk = bulkStudents.slice(i, i + CONCURRENCY);
                const results = await Promise.allSettled(
                    chunk.map(async (s) => {
                        const result = await _saveStudentConcessions({
                            admissionNumber: s.admissionNumber,
                            pinNo: s.pinNo,
                            studentName: s.studentName,
                            college: s.college || request.college,
                            course: s.course || request.course,
                            branch: s.branch || request.branch,
                            batch: s.batch || request.batch,
                            category: s.category,
                            concessions: s.concessions || [],
                            feeHeads,
                            codeMap,
                            user: req.user,
                            merge: true
                        });
                        return { ...result, admissionNumber: s.admissionNumber };
                    })
                );

                for (const outcome of results) {
                    if (outcome.status === 'rejected') {
                        errors.push({ admissionNumber: '?', message: outcome.reason?.message || String(outcome.reason) });
                    } else if (!outcome.value.ok) {
                        errors.push({ admissionNumber: outcome.value.admissionNumber, message: outcome.value.message });
                    } else {
                        saved++;
                    }
                }
            }

            if (saved === 0 && errors.length > 0) {
                return res.status(400).json({
                    message: errors[0].message || 'Failed to approve bulk request.',
                    warnings: errors.map(e => `${e.admissionNumber}: ${e.message}`)
                });
            }

            request.status = 'APPROVED';
            request.approvedBy = req.user?.username || 'Unknown';
            request.approvedByName = req.user?.name || '';
            request.concessionGivenBy = concessionGivenBy || '';
            await request.save();

            return res.json({
                message: `Bulk concession request approved (${saved} of ${bulkStudents.length} students updated).`,
                request,
                saved,
                total: bulkStudents.length,
                errors
            });
        }

        const { admissionNumber, pinNo, studentName, college, course, branch, batch, category, concessions } = request;

        // Prefer live student quota (students.stud_type → CONV/MANG/SPOT).
        // Request.category is the quota snapshot; never confuse with student_status.
        const [studentRows] = await db.query(
            `SELECT admission_number, student_name, college, course, branch, batch, current_year, current_semester, stud_type, student_status
             FROM students WHERE admission_number = ?`,
            [admissionNumber]
        );
        const student = studentRows[0] || null;
        if (student && student.student_status && /cancel/i.test(student.student_status)) {
            request.status = 'CANCELLED';
            await request.save();
            return res.status(400).json({ message: 'Cannot approve request: Student admission is cancelled' });
        }
        const effectiveQuota = student?.stud_type || category || 'Regular';
        const effectiveCollege = student?.college || college;
        const effectiveCourse = student?.course || course;
        const effectiveBranch = student?.branch || branch;
        const effectiveBatch = student?.batch || batch;

        // Re-use the exact same bulk-save logic -------------------------
        const feeHeads = await FeeHead.find({}).lean();
        const { codeMap } = buildFeeHeadMaps(feeHeads);

        // Prefer feeHeadCode over stored ObjectId, then persist matching catalog id+code
        const normalizedConcessions = (concessions || []).map(c => {
            const resolvedId = resolveFeeHeadId(c, codeMap);
            const resolvedFh = feeHeads.find(fh => fh._id.toString() === resolvedId);
            return formatConcessionEntry({
                feeHeadId:      resolvedId || c.feeHeadId,
                feeHeadCode:    resolvedFh ? resolvedFh.code : (c.feeHeadCode || ''),
                studentYear:    Number(c.studentYear),
                semester:       normalizeSemester(c.semester),
                amount:         c.amount,
                concessionType: c.concessionType,
                remarks:        c.remarks
            });
        }).filter(e => e.feeHeadId && e.studentYear);

        const validation = await validateRevisedEntriesAgainstStructures({
            entries: normalizedConcessions,
            college: effectiveCollege,
            course: effectiveCourse,
            branch: effectiveBranch,
            batch: effectiveBatch,
            category: effectiveQuota,
            codeMap
        });
        if (!validation.ok) {
            return res.status(400).json({ message: validation.message, warnings: validation.warnings });
        }

        // 1. Fetch existing approved request from MongoDB and merge
        let approvedRequest = await OverallConcessionRequest.findOne({
            admissionNumber,
            status: 'APPROVED'
        }).sort({ updatedAt: -1, createdAt: -1 });

        let existingFees = approvedRequest ? approvedRequest.concessions || [] : [];

        // Merge: request entries override matching keys, preserve others
        const mergedMap = {};
        existingFees.forEach(e => {
            const resolvedId = resolveFeeHeadId(e, codeMap) || String(e.feeHeadId || '');
            const resolvedFh = feeHeads.find(fh => fh._id.toString() === resolvedId);
            const normalizedExisting = formatConcessionEntry({
                feeHeadId:      resolvedId,
                feeHeadCode:    resolvedFh ? resolvedFh.code : (e.feeHeadCode || ''),
                studentYear:    Number(e.studentYear),
                semester:       normalizeSemester(e.semester),
                amount:         e.amount,
                concessionType: e.concessionType,
                remarks:        e.remarks
            });
            const key = `${normalizedExisting.feeHeadId}_${Number(normalizedExisting.studentYear)}_${normalizeSemester(normalizedExisting.semester) ?? 'null'}`;
            mergedMap[key] = normalizedExisting;
        });
        normalizedConcessions.forEach(c => {
            const key = `${c.feeHeadId}_${Number(c.studentYear)}_${normalizeSemester(c.semester) ?? 'null'}`;
            mergedMap[key] = c;
        });
        const mergedFees = Object.values(mergedMap);

        // 1. Mark request as APPROVED first so downstream sync reads updated concessions
        request.concessions      = mergedFees;
        request.status           = 'APPROVED';
        request.category         = effectiveQuota;
        request.college          = effectiveCollege || request.college;
        request.course           = effectiveCourse || request.course;
        request.branch           = effectiveBranch || request.branch;
        request.batch            = effectiveBatch || request.batch;
        request.approvedBy       = req.user?.username || 'Unknown';
        request.approvedByName   = req.user?.name || '';
        request.concessionGivenBy = concessionGivenBy || '';
        await request.save();

        // Clean up any older/superseded approved request for this student to prevent duplicate records
        if (approvedRequest && approvedRequest._id.toString() !== request._id.toString()) {
            await OverallConcessionRequest.findByIdAndDelete(approvedRequest._id);
        }

        // 2. Re-sync MongoDB StudentFee amounts & apply revised transactions once using preloaded feeHeads
        if (student) {
            await syncStandardFees(student, admissionNumber, feeHeads);
        }

        // Return enriched concessions for frontend to refresh
        const responseConcessions = mergedFees.map((c, idx) => ({
            id: `${request._id.toString()}_${idx}`,
            ...mapStoredEntryForResponse(c, feeHeads, codeMap)
        }));

        res.json({
            message: 'Concession request approved and fees updated.',
            request,
            revisedFees: responseConcessions
        });
    } catch (error) {
        console.error('Error approving concession request:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

// @desc    Update the entries of a PENDING concession request (edit before approval)
// @route   PUT /api/overall-concessions/requests/:id
const updateConcessionRequestEntries = async (req, res) => {
    try {
        const request = await OverallConcessionRequest.findById(req.params.id);
        if (!request) return res.status(404).json({ message: 'Request not found' });
        if (request.status !== 'PENDING' && request.status !== 'APPROVED') {
            return res.status(400).json({ message: `Request is already ${request.status}` });
        }
        if (request.status === 'APPROVED') {
            const role = String(req.user?.role || '').trim().toLowerCase();
            const perms = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
            const isApproverOrSuperadmin =
                role === 'superadmin' ||
                role === 'admin' ||
                perms.includes('overall_concession_requests_write') ||
                perms.includes('overall_concession_requests');
            if (!isApproverOrSuperadmin) {
                return res.status(403).json({
                    message: 'Only Superadmin or Concession Approvers can edit an approved request.'
                });
            }
        }

        const feeHeads = await FeeHead.find({}).lean();
        const { codeMap } = buildFeeHeadMaps(feeHeads);

        // Handle BULK request editing
        if (request.requestType === 'BULK') {
            const { students } = req.body;
            if (!Array.isArray(students) || students.length === 0) {
                return res.status(400).json({ message: 'At least one student with concession entries is required.' });
            }

            const existingByAdm = new Map((request.students || []).map(s => [String(s.admissionNumber).trim(), s]));
            const admList = [...new Set(students.map(s => String(s.admissionNumber || '').trim()).filter(Boolean))];
            const sqlStudentMap = {};
            if (admList.length > 0) {
                const [sqlRows] = await db.query(
                    `SELECT admission_number, student_name, pin_no, college, course, branch, batch, stud_type
                     FROM students WHERE admission_number IN (?)`,
                    [admList]
                );
                sqlRows.forEach(r => { sqlStudentMap[String(r.admission_number).trim()] = r; });
            }

            const updatedStudents = [];
            for (const s of students) {
                const adm = String(s.admissionNumber || '').trim();
                if (!adm) continue;
                const prevSt = existingByAdm.get(adm);
                const sqlSt = sqlStudentMap[adm];
                const normalizedEntries = (s.concessions || []).map(c => {
                    const resolvedId = resolveFeeHeadId(c, codeMap);
                    const resolvedFh = feeHeads.find(fh => fh._id.toString() === resolvedId);
                    return formatConcessionEntry({
                        feeHeadId:      resolvedId,
                        feeHeadCode:    resolvedFh ? resolvedFh.code : (c.feeHeadCode || ''),
                        studentYear:    Number(c.studentYear),
                        semester:       normalizeSemester(c.semester),
                        amount:         getConcessionAmount(c),
                        concessionType: c.concessionType,
                        remarks:        c.remarks
                    });
                }).filter(e => e.feeHeadId && e.studentYear);

                if (normalizedEntries.length === 0) continue;

                const resolvedCollege = sqlSt?.college || prevSt?.college || request.college;
                const resolvedCourse = sqlSt?.course || prevSt?.course || request.course;
                const resolvedBranch = sqlSt?.branch || prevSt?.branch || request.branch;
                const resolvedBatch = sqlSt?.batch || prevSt?.batch || request.batch;
                const resolvedCategory = sqlSt?.stud_type || prevSt?.category || 'Regular';

                const validation = await validateRevisedEntriesAgainstStructures({
                    entries: normalizedEntries,
                    college: resolvedCollege,
                    course: resolvedCourse,
                    branch: resolvedBranch,
                    batch: resolvedBatch,
                    category: resolvedCategory,
                    admissionNumber: adm,
                    codeMap
                });
                if (!validation.ok) {
                    return res.status(400).json({ message: `${adm}: ${validation.message}`, warnings: validation.warnings });
                }

                updatedStudents.push({
                    admissionNumber: adm,
                    studentName: sqlSt?.student_name || prevSt?.studentName || s.studentName || '',
                    pinNo: sqlSt?.pin_no || prevSt?.pinNo || s.pinNo || '-',
                    college: resolvedCollege,
                    course: resolvedCourse,
                    branch: resolvedBranch,
                    batch: resolvedBatch,
                    category: resolvedCategory,
                    concessions: normalizedEntries
                });
            }

            if (updatedStudents.length === 0) {
                return res.status(400).json({ message: 'No valid student concession entries provided.' });
            }

            request.students = updatedStudents;
            request.studentName = `Bulk Request (${updatedStudents.length} Students)`;
            if (req.body.remarks !== undefined) {
                request.remarks = String(req.body.remarks ?? '').trim();
            }
            await request.save();

            if (request.status === 'APPROVED') {
                for (const st of updatedStudents) {
                    const syncRes = await _saveStudentConcessions({
                        admissionNumber: st.admissionNumber,
                        pinNo: st.pinNo,
                        studentName: st.studentName,
                        college: st.college,
                        course: st.course,
                        branch: st.branch,
                        batch: st.batch,
                        category: st.category,
                        concessions: st.concessions,
                        feeHeads,
                        codeMap,
                        user: req.user,
                        merge: true
                    });
                    if (!syncRes.ok) {
                        return res.status(400).json({ message: `${st.admissionNumber}: ${syncRes.message}`, warnings: syncRes.warnings });
                    }
                }
            }

            const enrichedObj = request.toObject();
            enrichedObj.students = enrichedObj.students.map(st => ({
                ...st,
                studentQuota: sqlStudentMap[st.admissionNumber]?.stud_type || st.category || '',
                concessions: (st.concessions || []).map(c => {
                    const fh = feeHeads.find(f => f._id.toString() === String(c.feeHeadId));
                    return {
                        ...c,
                        feeHeadName: fh ? fh.name : (c.feeHeadCode || 'Unknown')
                    };
                })
            }));
            enrichedObj.totalEntries = enrichedObj.students.reduce((acc, st) => acc + (st.concessions?.length || 0), 0);

            return res.json({ message: 'Bulk request updated successfully.', request: enrichedObj });
        }

        const { concessions } = req.body;
        if (!Array.isArray(concessions) || concessions.length === 0) {
            return res.status(400).json({ message: 'At least one concession entry is required.' });
        }

        const normalizedEntries = concessions.map(c => {
            const resolvedId = resolveFeeHeadId(c, codeMap);
            const resolvedFh = feeHeads.find(fh => fh._id.toString() === resolvedId);
            return {
                feeHeadId:      resolvedId,
                feeHeadCode:    resolvedFh ? resolvedFh.code : (c.feeHeadCode || ''),
                studentYear:    Number(c.studentYear),
                semester:       normalizeSemester(c.semester),
                amount:         getConcessionAmount(c),
                concessionType: normalizeConcessionType(c.concessionType)
            };
        }).filter(e => e.feeHeadId && e.studentYear);

        if (normalizedEntries.length === 0) {
            return res.status(400).json({ message: 'No valid concession entries provided.' });
        }

        // Validate REVISED entries against the student's actual structure/quota
        const [studentRows] = await db.query(
            `SELECT college, course, branch, batch, stud_type FROM students WHERE admission_number = ?`,
            [request.admissionNumber]
        );
        const student = studentRows[0];
        const validation = await validateRevisedEntriesAgainstStructures({
            entries: normalizedEntries,
            college: student?.college || request.college,
            course: student?.course || request.course,
            branch: student?.branch || request.branch,
            batch: student?.batch || request.batch,
            category: student?.stud_type || request.category || 'Regular',
            admissionNumber: request.admissionNumber,
            codeMap
        });
        if (!validation.ok) {
            return res.status(400).json({ message: validation.message, warnings: validation.warnings });
        }

        if (request.status === 'APPROVED') {
            const syncRes = await _saveStudentConcessions({
                admissionNumber: request.admissionNumber,
                pinNo: request.pinNo,
                studentName: request.studentName,
                college: student?.college || request.college,
                course: student?.course || request.course,
                branch: student?.branch || request.branch,
                batch: student?.batch || request.batch,
                category: student?.stud_type || request.category || 'Regular',
                concessions: normalizedEntries,
                feeHeads,
                codeMap,
                user: req.user,
                merge: false
            });
            if (!syncRes.ok) {
                return res.status(400).json({ message: syncRes.message, warnings: syncRes.warnings });
            }
            const refreshed = await OverallConcessionRequest.findById(request._id);
            if (refreshed && req.body.remarks !== undefined) {
                refreshed.remarks = String(req.body.remarks ?? '').trim();
                await refreshed.save();
            }
            const finalReq = refreshed || request;
            const enriched = {
                ...finalReq.toObject(),
                studentQuota: student?.stud_type || '',
                concessions: (finalReq.concessions || []).map(c => {
                    const fh = feeHeads.find(f => f._id.toString() === String(c.feeHeadId));
                    return {
                        ...(c.toObject ? c.toObject() : c),
                        feeHeadName: fh ? fh.name : (c.feeHeadCode || 'Unknown')
                    };
                })
            };
            return res.json({ message: 'Approved concession updated and transactions synced.', request: enriched });
        }

        request.concessions = normalizedEntries;
        if (req.body.remarks !== undefined) {
            request.remarks = String(req.body.remarks ?? '').trim();
        }
        if (student) {
            request.college = student.college || request.college;
            request.course = student.course || request.course;
            request.branch = student.branch || request.branch;
            request.batch = student.batch || request.batch;
            request.category = student.stud_type || request.category || 'Regular';
        }
        await request.save();

        const enriched = {
            ...request.toObject(),
            studentQuota: student?.stud_type || '',
            concessions: request.concessions.map(c => {
                const fh = feeHeads.find(f => f._id.toString() === String(c.feeHeadId));
                return {
                    ...(c.toObject ? c.toObject() : c),
                    feeHeadName: fh ? fh.name : (c.feeHeadCode || 'Unknown')
                };
            })
        };

        res.json({ message: 'Request updated successfully.', request: enriched });
    } catch (error) {
        console.error('Error updating concession request:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

// @desc    Update top-level remarks for a concession request
// @route   PUT /api/overall-concessions/requests/:id/remarks
const updateConcessionRequestRemarks = async (req, res) => {
    try {
        const remarksStr = String(req.body?.remarks ?? '').trim();
        const request = await OverallConcessionRequest.findById(req.params.id);
        if (!request) return res.status(404).json({ message: 'Request not found' });

        request.remarks = remarksStr;
        await request.save();

        res.json({
            message: 'Remarks updated successfully.',
            remarks: request.remarks,
            request
        });
    } catch (error) {
        console.error('Error updating concession request remarks:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

// @desc    Update admissions lead reference for a concession request student
// @route   PUT /api/overall-concessions/requests/:id/reference
const updateConcessionRequestReference = async (req, res) => {
    try {
        const referenceName = String(req.body?.referenceName ?? '').trim();
        const request = await OverallConcessionRequest.findById(req.params.id).lean();
        if (!request) return res.status(404).json({ message: 'Request not found' });

        const admissionNumber = String(request.admissionNumber || '').trim();
        if (!admissionNumber) {
            return res.status(400).json({ message: 'Request has no admission number' });
        }

        if (!admissionsDb?.isConfigured) {
            return res.status(503).json({ message: 'Admissions database is not configured' });
        }

        const [existing] = await admissionsDb.query(
            `SELECT id, lead_data FROM admissions WHERE admission_number = ? LIMIT 1`,
            [admissionNumber]
        );
        if (!existing.length) {
            return res.status(404).json({
                message: `No admissions record found for admission number ${admissionNumber}`
            });
        }

        // Persist into lead_data.reference1 (and dynamicFields.reference1 when present)
        await admissionsDb.query(
            `UPDATE admissions
             SET lead_data = JSON_SET(
                    COALESCE(lead_data, JSON_OBJECT()),
                    '$.reference1', ?,
                    '$.dynamicFields.reference1', ?
                 ),
                 updated_at = NOW()
             WHERE admission_number = ?`,
            [referenceName, referenceName, admissionNumber]
        );

        res.json({
            message: 'Reference updated successfully.',
            admissionNumber,
            referenceName
        });
    } catch (error) {
        console.error('Error updating concession request reference:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

// @desc    Reject a concession request
// @route   PUT /api/overall-concessions/requests/:id/reject
const rejectConcessionRequest = async (req, res) => {
    try {
        const { rejectionReason } = req.body;
        const request = await OverallConcessionRequest.findById(req.params.id);
        if (!request) return res.status(404).json({ message: 'Request not found' });
        if (request.status !== 'PENDING') return res.status(400).json({ message: `Request is already ${request.status}` });

        request.status          = 'REJECTED';
        request.rejectionReason = rejectionReason || '';
        request.approvedBy      = req.user?.username || 'Unknown';
        request.approvedByName  = req.user?.name || '';
        await request.save();

        res.json({ message: 'Concession request rejected.', request });
    } catch (error) {
        console.error('Error rejecting concession request:', error);
        res.status(500).json({ message: 'Server Error', error: error.message });
    }
};

module.exports = {
    getOverallConcessions,
    saveOverallConcession,
    deleteOverallConcession,
    bulkSaveOverallConcessions,
    bulkSaveMultipleStudents,
    submitConcessionRequest,
    getConcessionRequests,
    approveConcessionRequest,
    updateConcessionRequestEntries,
    updateConcessionRequestRemarks,
    updateConcessionRequestReference,
    rejectConcessionRequest
};
