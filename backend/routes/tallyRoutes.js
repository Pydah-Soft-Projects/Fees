const express = require('express');
const router = express.Router();
const {
  getTallyConfig,
  updateTallyConfig,
  previewTallySync,
  exportTallyXml,
  pushToTally,
  getTallyLogs,
  fetchTallyMasters,
  createTallyLedger,
} = require('../controllers/tallyController');

router.get('/config', getTallyConfig);
router.put('/config', updateTallyConfig);
router.get('/preview', previewTallySync);
router.post('/export-xml', exportTallyXml);
router.post('/push', pushToTally);
router.get('/logs', getTallyLogs);
router.post('/masters', fetchTallyMasters);
router.post('/create-ledger', createTallyLedger);

module.exports = router;
