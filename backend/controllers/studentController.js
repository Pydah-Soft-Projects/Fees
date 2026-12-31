const db = require('../config/sqlDb');
const { syncStudentFeesByAdmissionNumber } = require('../services/studentFeeSyncService');
const collegeScope = require('../utils/collegeScope');
const courseScope = require('../utils/courseScope');

// @desc    Get all students
// @route   GET /api/students
const getStudents = async (req, res) => {
  try {
    let { college, collegeId, college_id, course, courseId, course_id, branch, batch, campusId, search, admission_number, pin_no } = req.query;

    const collegeResult = await collegeScope.resolveCollegeScope({
      user: req.user,
      college,
      collegeId: collegeId || college_id,
      campusId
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

    console.log('Attempting to fetch students from SQL with dynamic ID/name resolution...', {
      collegeIds: collegeResult.collegeIds,
      collegeNames: collegeResult.collegeNames,
      courseIds: courseResult.courseIds,
      courseNames: courseResult.courseNames,
      branch,
      batch
    });

    let query = `
      SELECT 
        id, admission_number, student_name, father_name, caste, 
        college, course, branch, student_mobile, parent_mobile1, parent_mobile2,
        student_status, fee_status, current_year, current_semester, pin_no, stud_type, batch, email,
        college_id, course_id, branch_id, category_id
      FROM students
    `;

    const conditions = [];
    const params = [];

    if (collegeResult.collegeIds.length > 0) {
      conditions.push(`(college_id IN (${collegeResult.collegeIds.map(() => '?').join(',')}) OR college IN (${collegeResult.collegeNames.map(() => '?').join(',')}))`);
      params.push(...collegeResult.collegeIds, ...collegeResult.collegeNames);
    }

    if (courseResult.courseIds.length > 0) {
      conditions.push(`(course_id IN (${courseResult.courseIds.map(() => '?').join(',')}) OR course IN (${courseResult.courseNames.map(() => '?').join(',')}))`);
      params.push(...courseResult.courseIds, ...courseResult.courseNames);
    }

    if (branch) {
      conditions.push('branch = ?');
      params.push(branch);
    }
    if (batch) {
      conditions.push('batch = ?');
      params.push(batch);
    }
    if (admission_number) {
      conditions.push('(admission_number = ? OR pin_no = ?)');
      params.push(admission_number, admission_number);
    }
    if (pin_no) {
      conditions.push('pin_no = ?');
      params.push(pin_no);
    }
    if (search) {
      conditions.push('(student_name LIKE ? OR admission_number LIKE ? OR pin_no LIKE ? OR student_mobile LIKE ?)');
      const searchPattern = `%${search}%`;
      params.push(searchPattern, searchPattern, searchPattern, searchPattern);
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(' AND ')}`;
    }

    const [rows] = await db.query(query, params);
    console.log(`Successfully fetched ${rows.length} students.`);

    // Fetch merit status records for students
    if (rows.length > 0) {
      try {
        const studentIds = rows.map(r => r.id).filter(Boolean);
        const admNos = rows.map(r => r.admission_number).filter(Boolean);
        const queryIds = [...new Set([...studentIds, ...admNos])];
        if (queryIds.length > 0) {
          const [meritRows] = await db.query(
            `SELECT id, student_id, student_year, merit_status, remarks, created_at, updated_at
             FROM student_merit_status
             WHERE student_id IN (?)
             ORDER BY student_year ASC`,
            [queryIds]
          );
          const meritMap = {};
          meritRows.forEach(m => {
            const sid = String(m.student_id);
            if (!meritMap[sid]) meritMap[sid] = [];
            meritMap[sid].push(m);
          });
          rows.forEach(r => {
            const merits = meritMap[String(r.id)] || meritMap[String(r.admission_number)] || [];
            r.meritStatusRecords = merits;
            r.merit_status = merits;
          });
        }
      } catch (meritErr) {
        console.error('Error fetching merit status in getStudents:', meritErr.message);
        rows.forEach(r => {
          r.meritStatusRecords = [];
          r.merit_status = [];
        });
      }
    }

    res.json(rows);
  } catch (error) {
    console.error('Error fetching students:', error);
    res.status(500).json({ message: 'Error fetching students form SQL Database', error: error.message });
  }
};

// @desc    Get Institutional Metadata (Colleges -> Courses -> Branches + Duration)
// @route   GET /api/students/metadata
const getStudentMetadata = async (req, res) => {
  try {
    const { campusId } = req.query;
    const allowedColleges = await collegeScope.getEffectiveCollegeNames(req.user, campusId);

    // Join tables to get valid hierarchy including total_years from courses table
    let collegeFilterSql = '';
    const collegeFilterParams = [];
    if (allowedColleges && allowedColleges.length > 0) {
      collegeFilterSql = ` AND cl.name IN (${allowedColleges.map(() => '?').join(',')})`;
      collegeFilterParams.push(...allowedColleges);
    }

    const [rows] = await db.query(`
      SELECT 
        cl.id as college_id,
        cl.name as college, 
        cl.code as collegeCode,
        c.id as course_id,
        c.name as course, 
        c.code as courseCode,
        c.total_years as course_total_years,
        cb.id as branch_id,
        cb.name as branch,
        cb.total_years as branch_total_years,
        cb.metadata as branch_metadata
      FROM colleges cl 
      JOIN courses c ON cl.id = c.college_id 
      JOIN course_branches cb ON c.id = cb.course_id
      WHERE cl.is_active = 1 AND c.is_active = 1 AND cb.is_active = 1
      ${collegeFilterSql}
      ORDER BY cl.name, c.name, cb.name
    `, collegeFilterParams);

    // Transform into hierarchical structure
    // { "College A": { "Course X": { branches: ["Branch 1"], total_years: 4, branchDetails: { ... } } } }

    // Also fetch distinct batches and categories (stud_type)
    const [batches] = await db.query(`SELECT DISTINCT batch FROM students WHERE batch IS NOT NULL AND batch != '' ORDER BY batch DESC`);
    const batchList = batches.map(b => b.batch);

    const [types] = await db.query(`SELECT code FROM student_quotas WHERE is_active = 1 ORDER BY sort_order ASC`);
    const categoryList = types.map(t => t.code);

    const [castes] = await db.query(`SELECT DISTINCT caste FROM students WHERE caste IS NOT NULL AND caste != '' ORDER BY caste`);
    const casteList = castes.map(c => c.caste);

    const [casteCategoryRows] = await db.query(`SELECT name FROM caste_categories WHERE is_active = 1 ORDER BY sort_order ASC, name ASC`);
    const casteCategoryList = casteCategoryRows.map(c => c.name);

    const [statusRows] = await db.query(`SELECT DISTINCT student_status FROM students WHERE student_status IS NOT NULL AND student_status != '' ORDER BY student_status`);
    const statusList = statusRows.map(s => s.student_status);

    const hierarchy = {};
    const collegeCodes = {};
    const collegeIds = {};
    const courseIds = {};
    
    // Dynamic scoping down by resolved numeric course IDs from user profile
    const allowedCourseIds = await courseScope.resolveAllowedCourseIds(req.user);

    rows.forEach(row => {
      const cid = Number(row.course_id);
      if (allowedCourseIds !== null && !allowedCourseIds.has(cid)) {
        return;
      }
      if (row.college && row.collegeCode) {
        collegeCodes[row.college] = row.collegeCode.toUpperCase().trim();
      }
      if (row.college && row.college_id) {
        collegeIds[row.college] = Number(row.college_id);
      }
      if (row.college && row.course && row.course_id) {
        courseIds[`${row.college}|${row.course}`] = Number(row.course_id);
      }

      let effectiveYears = Number(row.branch_total_years || row.course_total_years || 4);
      let parsedMeta = null;
      if (row.branch_metadata) {
        try {
          parsedMeta = typeof row.branch_metadata === 'string'
            ? JSON.parse(row.branch_metadata)
            : row.branch_metadata;
        } catch (e) {
          parsedMeta = null;
        }
      }

      if (parsedMeta) {
        if (parsedMeta.hasAdditionalYear || parsedMeta.additionalYear) {
          const addYr = Number(parsedMeta.additionalYear);
          if (!isNaN(addYr) && addYr > 0) {
            effectiveYears = Math.max(effectiveYears, addYr);
          } else {
            effectiveYears = effectiveYears + 1;
          }
        }
      }

      if (!hierarchy[row.college]) {
        hierarchy[row.college] = {};
      }
      if (!hierarchy[row.college][row.course]) {
        hierarchy[row.college][row.course] = {
          id: cid,
          course_id: cid,
          college_id: Number(row.college_id),
          code: row.courseCode,
          branches: [],
          branchDetails: {},
          total_years: Number(row.course_total_years || 4)
        };
      }

      if (!hierarchy[row.college][row.course].branches.includes(row.branch)) {
        hierarchy[row.college][row.course].branches.push(row.branch);
      }

      hierarchy[row.college][row.course].branchDetails[row.branch] = {
        total_years: effectiveYears,
        hasAdditionalYear: !!(parsedMeta && (parsedMeta.hasAdditionalYear || parsedMeta.additionalYear)),
        additionalYear: parsedMeta?.additionalYear || null,
        additionalYearSemesters: parsedMeta?.additionalYearSemesters || null
      };
    });

    // Course → total_years from courses table (SQL schema: courses.total_years) – dynamic per course (scoped to allowed colleges)
    let courseQuery = `
      SELECT c.id, c.college_id, c.name, c.total_years 
      FROM courses c
      JOIN colleges cl ON c.college_id = cl.id
      WHERE c.is_active = 1 AND cl.is_active = 1 AND c.name IS NOT NULL AND c.name != ""
    `;
    const courseParams = [];
    if (allowedColleges && allowedColleges.length > 0) {
      courseQuery += ` AND cl.name IN (${allowedColleges.map(() => '?').join(',')})`;
      courseParams.push(...allowedColleges);
    }
    const [courseRows] = await db.query(courseQuery, courseParams);
    const courseYears = {};
    courseRows.forEach((r) => {
      const cid = Number(r.id);
      if (allowedCourseIds !== null && !allowedCourseIds.has(cid)) {
        return;
      }
      const years = r.total_years != null ? Number(r.total_years) : 4;
      if (r.name && !(r.name in courseYears)) courseYears[r.name] = Math.max(1, Math.min(years, 10));
    });

    // Fetch mapping of Categories per College, Course, Batch
    const [categoryRows] = await db.query(`
      SELECT DISTINCT 
         college_id,
         course_id,
         TRIM(college) as college, 
         TRIM(course) as course, 
         TRIM(batch) as batch, 
         stud_type as category 
       FROM students 
       WHERE stud_type IS NOT NULL AND stud_type != '' AND student_status = 'Regular'
     `);
     
     const categoryMapping = {};
     categoryRows.forEach(row => {
       const cid = Number(row.course_id);
       if (allowedCourseIds !== null && cid && !allowedCourseIds.has(cid)) {
         return;
       }
       // Normalize values for key matching (lowercase and trimmed)
       const college = String(row.college || '').trim().toLowerCase();
       const course = String(row.course || '').trim().toLowerCase();
       const batch = String(row.batch || '').trim().toLowerCase();
       const key = `${college}|${course}|${batch}`;
       
       if (!categoryMapping[key]) categoryMapping[key] = [];
       if (!categoryMapping[key].includes(row.category)) {
         categoryMapping[key].push(row.category);
       }
     });
 
     res.json({
       hierarchy,
       batches: batchList,
       categories: categoryList,
       castes: casteList,
       casteCategories: casteCategoryList,
       statuses: statusList,
       categoryMapping,
       courseYears,
       collegeCodes,
       collegeIds,
       courseIds,
       scopedColleges: allowedColleges,
     });
  } catch (error) {
    console.error('Error fetching metadata:', error);
    res.status(500).json({ message: 'Failed to fetch metadata' });
  }
};

// @desc    Get Single Student by Admission Number
// @route   GET /api/students/:id
// @query   includePhoto=1  — include student_photo longtext (slow; avoid on fee-collection open)
// @query   photoOnly=1     — return only { student_photo } for deferred photo load
const getStudentByAdmissionNumber = async (req, res) => {
  try {
    const { id } = req.params;
    const includePhoto = req.query.includePhoto === '1' || req.query.includePhoto === 'true';
    const photoOnly = req.query.photoOnly === '1' || req.query.photoOnly === 'true';

    if (photoOnly) {
      const [rows] = await db.query(
        `SELECT college, student_photo FROM students WHERE admission_number = ?`,
        [id]
      );
      if (rows.length === 0) {
        return res.status(404).json({ message: 'Student not found' });
      }
      const allowedColleges = await collegeScope.getUserCollegeNames(req.user);
      if (allowedColleges && !allowedColleges.includes(rows[0].college)) {
        return res.status(403).json({ message: 'Access denied for this student' });
      }
      return res.json({ student_photo: rows[0].student_photo || null });
    }

    // student_photo is LONGTEXT (base64) — exclude by default so Fee Collection opens fast
    const sql = includePhoto
      ? `SELECT *,
                JSON_UNQUOTE(JSON_EXTRACT(student_data, '$.permit_ending_date')) AS permit_ending_date,
                JSON_UNQUOTE(JSON_EXTRACT(student_data, '$.permit_remarks')) AS permit_remarks
         FROM students WHERE admission_number = ?`
      : `SELECT id, admission_number, pin_no, student_name, student_mobile, father_name,
                email, gender, caste, college, course, branch, batch, stud_type, scholar_status,
                current_year, current_semester, student_status, fee_status, registration_status,
                parent_mobile1, parent_mobile2, student_address, dob, adhar_no,
                college_id, course_id, branch_id, category_id,
                JSON_UNQUOTE(JSON_EXTRACT(student_data, '$.permit_ending_date')) AS permit_ending_date,
                JSON_UNQUOTE(JSON_EXTRACT(student_data, '$.permit_remarks')) AS permit_remarks
         FROM students WHERE admission_number = ?`;

    const [rows] = await db.query(sql, [id]);

    if (rows.length === 0) {
      return res.status(404).json({ message: 'Student not found' });
    }

    const allowedColleges = await collegeScope.getUserCollegeNames(req.user);
    if (allowedColleges && !collegeScope.isCollegeAllowed(rows[0].college, allowedColleges)) {
      return res.status(403).json({ message: 'Access denied for this student' });
    }

    // Fetch scholarship records for this student
    const [scholarships] = await db.query(
      `SELECT student_year, student_semester, eligible, sanctioned_amount, released_amount, application_id, proceeding 
       FROM student_scholarship 
       WHERE student_id = ? 
       ORDER BY student_year ASC, student_semester ASC`,
      [rows[0].id]
    );
    rows[0].scholarships = scholarships || [];

    // Fetch merit status records for this student
    try {
      const [meritRecords] = await db.query(
        `SELECT id, student_id, student_year, merit_status, remarks, created_at, updated_at
         FROM student_merit_status
         WHERE student_id = ? OR CAST(student_id AS CHAR) = ?
         ORDER BY student_year ASC`,
        [rows[0].id, String(rows[0].admission_number || '')]
      );
      rows[0].meritStatusRecords = meritRecords || [];
      rows[0].merit_status = meritRecords || [];
    } catch (meritErr) {
      rows[0].meritStatusRecords = [];
      rows[0].merit_status = [];
    }

    // Fallback to latest UPDATE_FEE_STATUS audit log if permit details are not in student_data
    if (String(rows[0].fee_status || '').trim().toLowerCase() === 'permitted' && (!rows[0].permit_ending_date || rows[0].permit_ending_date === 'null' || !rows[0].permit_remarks || rows[0].permit_remarks === 'null')) {
      try {
        const [permitLogs] = await db.query(
          `SELECT details FROM audit_logs
           WHERE action_type = 'UPDATE_FEE_STATUS' AND entity_id = ?
           ORDER BY id DESC LIMIT 1`,
          [rows[0].admission_number]
        );
        if (permitLogs.length > 0 && permitLogs[0].details) {
          const d = typeof permitLogs[0].details === 'string'
            ? JSON.parse(permitLogs[0].details)
            : permitLogs[0].details;
          if ((!rows[0].permit_ending_date || rows[0].permit_ending_date === 'null') && d?.permit_ending_date) {
            rows[0].permit_ending_date = d.permit_ending_date;
          }
          if ((!rows[0].permit_remarks || rows[0].permit_remarks === 'null') && d?.permit_remarks) {
            rows[0].permit_remarks = d.permit_remarks;
          }
        }
      } catch (_auditErr) {
        // Non-fatal fallback
      }
    }

    // Fetch EMS Due Management condonation fee (display only, only when saved in EMS)
    try {
      const [dueOverrideRows] = await db.query(
        `SELECT condonationEnabled, condonationAmount, condonationPaid,
                condonation_paid_amount, condonation_remarks,
                academic_year_id, academic_year_label, semester,
                eligibility_status, updatedBy, updatedAt
         FROM due_management_overrides
         WHERE (studentId = ? OR admissionNumber = ? OR (pinNo IS NOT NULL AND pinNo = ?))
           AND academic_year_id IS NOT NULL
           AND semester IS NOT NULL
           AND condonationEnabled = 1
           AND condonationAmount IS NOT NULL
           AND condonationAmount > 0
         ORDER BY (studentId = ?) DESC,
                  COALESCE(academic_year_label, '') DESC,
                  COALESCE(semester, 0) DESC,
                  id DESC`,
        [rows[0].id, rows[0].admission_number, rows[0].pin_no || '', rows[0].id]
      );
      if (dueOverrideRows.length > 0) {
        const mapped = dueOverrideRows.map((r) => ({
          enabled: Boolean(r.condonationEnabled),
          amount: r.condonationAmount != null ? Number(r.condonationAmount) : 0,
          paid: Boolean(r.condonationPaid),
          paidAmount: r.condonation_paid_amount != null ? Number(r.condonation_paid_amount) : null,
          remarks: r.condonation_remarks || null,
          academicYearId: r.academic_year_id != null ? Number(r.academic_year_id) : null,
          academicYearLabel: r.academic_year_label || null,
          semester: r.semester != null ? Number(r.semester) : null,
          eligibilityStatus: r.eligibility_status || null,
          updatedBy: r.updatedBy || null,
          updatedAt: r.updatedAt || null,
        }));
        rows[0].emsCondonation = mapped[0];
        rows[0].emsCondonations = mapped;
      } else {
        rows[0].emsCondonation = null;
        rows[0].emsCondonations = [];
      }
    } catch (_dueErr) {
      // Non-fatal if due_management_overrides table does not exist in this environment
      rows[0].emsCondonation = null;
      rows[0].emsCondonations = [];
    }

    res.json(rows[0]);
  } catch (error) {
    console.error('Error fetching student details:', error);
    res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Search students by Name, Pin, or Admission No
// @route   GET /api/students/search
const searchStudents = async (req, res) => {
    try {
        const { q, campusId } = req.query;
        if (!q || !q.trim()) return res.json([]);

        const trimmedQ = q.trim();
        const allowedColleges = await collegeScope.getEffectiveCollegeNames(req.user, campusId);
        const cleanQ = trimmedQ.replace(/[^a-zA-Z0-9]/g, '');

        const containsTerm = `%${trimmedQ}%`;
        const prefixTerm = `${trimmedQ}%`;
        const cleanContainsTerm = `%${cleanQ}%`;
        const cleanPrefixTerm = `${cleanQ}%`;

        let whereClause = `
            WHERE (
                student_name LIKE ? 
                OR pin_no LIKE ? 
                OR admission_number LIKE ? 
                OR student_mobile LIKE ?
                ${cleanQ.length > 0 ? `
                OR REPLACE(REPLACE(REPLACE(admission_number, '-', ''), '/', ''), ' ', '') LIKE ?
                OR REPLACE(REPLACE(REPLACE(pin_no, '-', ''), '/', ''), ' ', '') LIKE ?
                ` : ''}
            )
        `;

        const params = [containsTerm, containsTerm, containsTerm, containsTerm];
        if (cleanQ.length > 0) {
            params.push(cleanContainsTerm, cleanContainsTerm);
        }

        if (allowedColleges && allowedColleges.length > 0) {
            whereClause += ` AND college IN (${allowedColleges.map(() => '?').join(',')})`;
            params.push(...allowedColleges);
        }

        const orderClause = `
            ORDER BY 
                CASE 
                    WHEN student_name = ? THEN 1
                    WHEN pin_no = ? THEN 2
                    WHEN admission_number = ? THEN 3
                    WHEN student_name LIKE ? THEN 4
                    WHEN pin_no LIKE ? THEN 5
                    WHEN admission_number LIKE ? THEN 6
                    WHEN student_name LIKE ? THEN 7
                    WHEN pin_no LIKE ? THEN 8
                    WHEN admission_number LIKE ? THEN 9
                    ${cleanQ.length > 0 ? `
                    WHEN REPLACE(REPLACE(REPLACE(pin_no, '-', ''), '/', ''), ' ', '') LIKE ? THEN 10
                    WHEN REPLACE(REPLACE(REPLACE(admission_number, '-', ''), '/', ''), ' ', '') LIKE ? THEN 11
                    ` : ''}
                    ELSE 12
                END,
                student_name ASC
        `;

        params.push(
            trimmedQ,       // 1: Exact Name
            trimmedQ,       // 2: Exact Pin
            trimmedQ,       // 3: Exact Adm No
            prefixTerm,     // 4: Name starts with search term
            prefixTerm,     // 5: Pin starts with search term
            prefixTerm,     // 6: Adm No starts with search term
            containsTerm,   // 7: Name contains search term
            containsTerm,   // 8: Pin contains search term
            containsTerm    // 9: Adm No contains search term
        );

        if (cleanQ.length > 0) {
            params.push(cleanPrefixTerm, cleanPrefixTerm);
        }

        const query = `
            SELECT admission_number, student_name, pin_no, caste, college, course, branch, batch, current_year, current_semester, student_photo, student_mobile,
                   college_id, course_id, branch_id, category_id
            FROM students 
            ${whereClause}
            ${orderClause}
            LIMIT 20
        `;

        const [rows] = await db.query(query, params);
        res.json(rows);
    } catch (error) {
        console.error('Error searching students:', error);
        res.status(500).json({ message: 'Server Error' });
    }
};

// @desc    Create a new student
// @route   POST /api/students
const createStudent = async (req, res) => {
  try {
    const {
      admission_number,
      pin_no,
      student_name,
      father_name,
      student_mobile,
      email,
      college,
      course,
      branch,
      batch,
      student_status = 'Active',
      stud_type = 'Regular',
      caste = null,
      current_year = 1,
      current_semester = 1
    } = req.body;

    if (!admission_number || !student_name || !college || !course || !branch || !batch || !pin_no) {
      return res.status(400).json({ message: 'Please provide all required fields (Admission Number, Pin Number, Name, College, Course, Branch, Batch).' });
    }

    // Check if admission number already exists
    const [existingAdm] = await db.query('SELECT id FROM students WHERE admission_number = ?', [admission_number]);
    if (existingAdm && existingAdm.length > 0) {
      return res.status(400).json({ message: `Student with Admission Number ${admission_number} already exists.` });
    }

    // Check if PIN number already exists
    const [existingPin] = await db.query('SELECT id FROM students WHERE pin_no = ?', [pin_no]);
    if (existingPin && existingPin.length > 0) {
      return res.status(400).json({ message: `Student with Pin Number ${pin_no} already exists.` });
    }

    // Insert student
    const insertQuery = `
      INSERT INTO students (
        admission_number, pin_no, student_name, father_name, student_mobile, email,
        college, course, branch, batch, student_status, stud_type, caste,
        current_year, current_semester
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const [result] = await db.query(insertQuery, [
      admission_number.trim(),
      pin_no.trim(),
      student_name.trim(),
      father_name ? father_name.trim() : null,
      student_mobile ? student_mobile.trim() : null,
      email ? email.trim() : null,
      college.trim(),
      course.trim(),
      branch.trim(),
      String(batch).trim(),
      student_status,
      stud_type && String(stud_type).trim() !== '' ? String(stud_type).trim() : 'Regular',
      caste && String(caste).trim() !== '' ? String(caste).trim() : null,
      Number(current_year),
      Number(current_semester)
    ]);

    // Insert merit status if provided
    if (req.body.merit_status || req.body.meritStatusRecords) {
      try {
        const meritVal = String(req.body.merit_status || '').toLowerCase().trim();
        const recordsToInsert = Array.isArray(req.body.meritStatusRecords) && req.body.meritStatusRecords.length > 0
          ? req.body.meritStatusRecords
          : (['yes', 'no'].includes(meritVal) ? [{ student_year: Number(current_year) || 1, merit_status: meritVal }] : []);

        for (const mRec of recordsToInsert) {
          const mStatus = String(mRec.merit_status || '').toLowerCase().trim();
          if (['yes', 'no'].includes(mStatus)) {
            await db.query(
              `INSERT INTO student_merit_status (student_id, student_year, merit_status, remarks) VALUES (?, ?, ?, ?)`,
              [result.insertId, Number(mRec.student_year) || 1, mStatus, mRec.remarks || null]
            );
          }
        }
      } catch (meritInsertErr) {
        console.error('Error inserting merit status during student creation:', meritInsertErr.message);
      }
    }

    res.status(201).json({
      message: 'Student created successfully',
      studentId: result.insertId,
      student: {
        id: result.insertId,
        admission_number,
        pin_no,
        student_name,
        college,
        course,
        branch,
        batch
      }
    });

  } catch (error) {
    console.error('Error creating student:', error);
    res.status(500).json({ message: 'Error creating student in SQL database', error: error.message });
  }
};

// @desc    Sync student fee demands from matching fee structures (create missing, update amounts)
// @route   POST /api/students/:id/sync-fees
const syncStudentFeesForCollection = async (req, res) => {
  try {
    const admissionNo = String(req.params.id || '').trim();
    if (!admissionNo) {
      return res.status(400).json({ message: 'Admission number is required' });
    }

    const [rows] = await db.query(
      'SELECT admission_number, college FROM students WHERE admission_number = ?',
      [admissionNo]
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: 'Student not found' });
    }

    const allowedColleges = await collegeScope.getUserCollegeNames(req.user);
    if (allowedColleges && !allowedColleges.includes(rows[0].college)) {
      return res.status(403).json({ message: 'Access denied for this student' });
    }

    const result = await syncStudentFeesByAdmissionNumber(admissionNo);
    res.json({
      message: 'Student fees synced successfully',
      ...result
    });
  } catch (error) {
    console.error('Error syncing student fees:', error);
    const status = error.statusCode || 500;
    res.status(status).json({ message: error.message || 'Failed to sync student fees' });
  }
};

// @desc    Update student SDMS fee_status (due, no due, permitted)
// @route   PATCH /api/students/:id/fee-status
const ALLOWED_SDMS_FEE_STATUSES = ['due', 'no due', 'permitted'];

const getISTDateString = () => {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
};

const updateStudentFeeStatus = async (req, res) => {
  try {
    const admissionNo = String(req.params.id || '').trim();
    if (!admissionNo) {
      return res.status(400).json({ message: 'Admission number is required' });
    }

    const rawStatus = req.body?.fee_status;
    const normalizedStatus = String(rawStatus || '').trim().toLowerCase();
    if (!ALLOWED_SDMS_FEE_STATUSES.includes(normalizedStatus)) {
      return res.status(400).json({
        message: 'Invalid fee status. Allowed values: due, no due, permitted'
      });
    }

    const permitEndingDate = req.body?.permit_ending_date ? String(req.body.permit_ending_date).trim() : null;
    const permitRemarks = req.body?.permit_remarks ? String(req.body.permit_remarks).trim() : null;

    if (normalizedStatus === 'permitted') {
      if (!permitEndingDate) {
        return res.status(400).json({
          message: 'Permit ending date is required when fee status is "permitted"'
        });
      }
      if (!permitRemarks) {
        return res.status(400).json({
          message: 'Permit remarks are required when fee status is "permitted"'
        });
      }
    }

    const [rows] = await db.query(
      'SELECT id, admission_number, college, fee_status, student_data FROM students WHERE admission_number = ?',
      [admissionNo]
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: 'Student not found' });
    }

    const allowedColleges = await collegeScope.getUserCollegeNames(req.user);
    if (allowedColleges && !collegeScope.isCollegeAllowed(rows[0].college, allowedColleges)) {
      return res.status(403).json({ message: 'Access denied for this student' });
    }

    const [cols] = await db.query('SHOW COLUMNS FROM students');
    const colSet = new Set(cols.map((c) => c.Field));

    const isFeeCleared = ['no due', 'permitted'].includes(normalizedStatus);
    const todayStr = getISTDateString();
    const isPermitExpired = normalizedStatus === 'permitted' && permitEndingDate && permitEndingDate < todayStr;

    const setClauses = ['fee_status = ?'];
    const updateParams = [normalizedStatus];

    if (colSet.has('permit_ending_date')) {
      setClauses.push('permit_ending_date = ?');
      updateParams.push(normalizedStatus === 'permitted' ? permitEndingDate : null);
    }
    if (colSet.has('permit_remarks')) {
      setClauses.push('permit_remarks = ?');
      updateParams.push(normalizedStatus === 'permitted' ? permitRemarks : null);
    }
    if (colSet.has('registration_status') && (!isFeeCleared || isPermitExpired)) {
      setClauses.push('registration_status = ?');
      updateParams.push('pending');
    }

    if (colSet.has('student_data')) {
      let parsed = {};
      try {
        parsed = rows[0].student_data ? JSON.parse(rows[0].student_data) : {};
      } catch (_e) {
        parsed = {};
      }
      parsed.fee_status = normalizedStatus;
      parsed['Fee Status'] = normalizedStatus;
      if (normalizedStatus === 'permitted') {
        parsed.permit_ending_date = permitEndingDate;
        parsed['Permit Ending Date'] = permitEndingDate;
        parsed.permit_remarks = permitRemarks;
        parsed['Permit Remarks'] = permitRemarks;
      } else {
        delete parsed.permit_ending_date;
        delete parsed['Permit Ending Date'];
        delete parsed.permit_remarks;
        delete parsed['Permit Remarks'];
      }
      if (!isFeeCleared || isPermitExpired) {
        parsed.registration_status = 'pending';
        parsed['Registration Status'] = 'pending';
      }
      setClauses.push('student_data = ?');
      updateParams.push(JSON.stringify(parsed));
    }

    updateParams.push(admissionNo);
    await db.query(
      `UPDATE students SET ${setClauses.join(', ')} WHERE admission_number = ?`,
      updateParams
    );

    // Log UPDATE_FEE_STATUS in SDMS audit_logs so SDMS Edit History reflects changes made from Fee Collection
    try {
      const actorName = req.user?.name || req.user?.fullName || req.user?.username || req.user?.email || null;
      const actorEmail = req.user?.email || null;
      const actorUsername = req.user?.username || null;
      const actorRole = req.user?.role || null;
      const updatedByLabel =
        actorName && (actorEmail || actorUsername) && actorName !== (actorEmail || actorUsername)
          ? `${actorName} (${actorEmail || actorUsername})`
          : actorName || actorEmail || actorUsername || req.user?.id || null;

      await db.query(
        `INSERT INTO audit_logs (action_type, entity_type, entity_id, details, ip_address)
         VALUES ('UPDATE_FEE_STATUS', 'STUDENT', ?, ?, ?)`,
        [
          admissionNo,
          JSON.stringify({
            source: 'fee_portal',
            portal: 'FEES',
            portal_label: 'Fee Portal',
            fee_status: normalizedStatus,
            previous_fee_status: rows[0].fee_status || null,
            permit_ending_date: normalizedStatus === 'permitted' ? permitEndingDate : null,
            permit_remarks: normalizedStatus === 'permitted' ? permitRemarks : null,
            updated_by: updatedByLabel,
            updated_by_name: actorName,
            updated_by_email: actorEmail || actorUsername,
            updated_by_role: actorRole,
          }),
          req.ip || null
        ]
      );
    } catch (_auditWriteErr) {
      // Non-fatal
    }

    res.json({
      message: 'Student fee status updated successfully',
      admission_number: admissionNo,
      fee_status: normalizedStatus,
      permit_ending_date: normalizedStatus === 'permitted' ? permitEndingDate : null,
      permit_remarks: normalizedStatus === 'permitted' ? permitRemarks : null
    });
  } catch (error) {
    console.error('Error updating student fee status:', error);
    res.status(500).json({ message: 'Failed to update student fee status' });
  }
};

module.exports = {
  getStudents,
  getStudentMetadata,
  getStudentByAdmissionNumber,
  searchStudents,
  createStudent,
  syncStudentFeesForCollection,
  updateStudentFeeStatus
};