/**
 * Drive.gs — Google Drive folder + file helpers for doodles and backups.
 * Images stay private; the app only ever reads them back through the server
 * (NFR-406), never via a shared Drive link.
 */

var DRIVE_ROOT_NAME = 'Daily Talent';

/** Ensure the root "Daily Talent" folder exists; cache its id in properties. */
function driveRoot_() {
  var id = prop_(PROP.DRIVE_ROOT);
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* fall through */ }
  }
  var it = DriveApp.getFoldersByName(DRIVE_ROOT_NAME);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(DRIVE_ROOT_NAME);
  PropertiesService.getScriptProperties().setProperty(PROP.DRIVE_ROOT, folder.getId());
  return folder;
}

/** Ensure a direct child folder of the root exists (e.g. "낙서", "백업"). */
function driveSub_(name) {
  var root = driveRoot_();
  var it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}

/** Save a PNG blob to the doodle folder, return its file id. */
function saveDoodleFile_(blob, name) {
  var folder = driveSub_('낙서');
  var file = folder.createFile(blob.setName(name));
  return file.getId();
}

/** Read a doodle file back as a data: URL (server-mediated, NFR-406). */
function doodleDataUrl_(fileId) {
  try {
    var blob = DriveApp.getFileById(fileId).getBlob();
    return 'data:image/png;base64,' + Utilities.base64Encode(blob.getBytes());
  } catch (e) {
    return null;
  }
}

/**
 * Save or overwrite a novel episode's full text in Drive (`소설/` subfolder) so
 * long AI-assisted chapters never bloat Spreadsheet cells or slow down sheet
 * reads. When `append` is true and `existingFileId` is present, appends the
 * chunk to the existing file for multi-part uploads.
 */
function saveNovelTextFile_(text, name, existingFileId, append) {
  var folder = driveSub_('소설');
  var content = String(text || '');
  if (existingFileId) {
    try {
      var existing = DriveApp.getFileById(existingFileId);
      if (append) {
        content = existing.getBlob().getDataAsString('UTF-8') + content;
      }
      existing.setContent(content);
      return { fileId: existing.getId(), fullText: content };
    } catch (e) {
      // If the file was deleted from Drive, recreate it below.
    }
  }
  var blob = Utilities.newBlob(content, 'text/plain; charset=utf-8', name);
  var file = folder.createFile(blob);
  return { fileId: file.getId(), fullText: content };
}

/** Read a novel episode's full UTF-8 text from Drive by fileId. */
function readNovelTextFile_(fileId) {
  if (!fileId) return '';
  try {
    return DriveApp.getFileById(fileId).getBlob().getDataAsString('UTF-8');
  } catch (e) {
    return '';
  }
}
