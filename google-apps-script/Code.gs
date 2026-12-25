/**
 * PENTACLE NEWYORK COMPANY — Google Sheets Automatic Sync Script
 * Target Spreadsheet:
 * https://docs.google.com/spreadsheets/d/1x9m_mM_Kk7scY3c68DdplsKlXSpAbdK8oGUFQLdAAw4/edit?gid=0#gid=0
 *
 * SETUP (takes ~60 seconds):
 * 1. Open the spreadsheet above.
 * 2. Go to Extensions -> Apps Script.
 * 3. Paste this entire file into Code.gs and save.
 * 4. Click Deploy -> New deployment -> Select type: Web app.
 * 5. Set "Execute as": Me, and "Who has access": Anyone.
 * 6. Copy the Web app URL and set it as GOOGLE_APPS_SCRIPT_URL in your server environment.
 */

const SHEET_ID = '1x9m_mM_Kk7scY3c68DdplsKlXSpAbdK8oGUFQLdAAw4';
const HEADERS = [
  'Serial Number',
  'Token Number',
  'Customer Full Name',
  'Mobile Number',
  'Complete Address',
  'Email Address',
  'Registration Date',
  'Registration Time',
];

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const sheet = ss.getSheets()[0];

    if (sheet.getLastRow() === 0) {
      sheet.appendRow(HEADERS);
      sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    }

    const data = JSON.parse(e.postData.contents);

    // Avoid duplicate token rows
    const tokenCol = sheet.getLastRow() > 1
      ? sheet.getRange(2, 2, sheet.getLastRow() - 1, 1).getValues().flat()
      : [];
    if (tokenCol.includes(data.tokenNumber)) {
      return ContentService
        .createTextOutput(JSON.stringify({ ok: true, duplicate: true }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    sheet.appendRow([
      data.serialNumber,
      data.tokenNumber,
      data.fullName,
      data.mobile,
      data.address,
      data.email,
      data.registrationDate,
      data.registrationTime,
    ]);

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}
