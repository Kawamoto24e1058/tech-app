/**
 * テック部 会計アプリ ⇔ スプレッドシート「部員計算」の同期
 *
 * 置き場所：アプリの「会計」→「設定」→「スプレッドシート連携」の「スクリプトをコピー」で、
 *   接続先が埋まったものをコピーし、スプレッドシートの「拡張機能」→「Apps Script」に貼る。
 * 使い方：シートを開き直すとメニュー「アプリ連携」が出る。最初に「初期設定」を1回だけ実行する
 *   （部長がコピーしたスクリプトには鍵が入っているので、貼る作業はない）。
 *
 * 決まりごと
 *  - 名前はシートが正本（アプリでは変えない）
 *  - 状態（現役／引退／退部）と役職は「後から変えた方」を採用する。
 *    シートで変えた時刻は、自動で「同期:更新日時」列に記録される
 *  - 部費の状況はアプリが正本。「部費（アプリ）」列に書き込まれる
 *  - 電話番号・MBTI などは送らない（アプリに渡すのは 学籍番号・名前・状態・役職 だけ）
 */

var CONFIG = {
  SHEET: '部員計算',
  HEADER_ROW: 2,                 // 「役職」「状態」などが書いてある行
  DOMAIN: 'andrew.ac.jp',
  SUPABASE_URL: '__SUPABASE_URL__',
  // 公開してよいキー（ブラウザのアプリにも入っているもの）。秘密の鍵ではない
  PUBLISHABLE_KEY: '__PUBLISHABLE_KEY__',
  // 同期の鍵。部長がアプリでコピーすると自動で入る（名簿と部費の同期にしか使えない）
  SYNC_TOKEN: '__SYNC_TOKEN__',
  COL: { title: '役職', status: '状態', sid: '学籍番号', name: '名前' },
  STAMP_HEADER: '同期:更新日時',
  FEE_HEADER: '部費（アプリ）',
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('アプリ連携')
    .addItem('今すぐ同期', 'syncNow')
    .addItem('初期設定（鍵の登録と自動同期）', 'setup')
    .addToUi();
}

/** シートを手で編集したら、その行の「同期:更新日時」を記録する（単純トリガー） */
function onEdit(e) {
  var sh = e.range.getSheet();
  if (sh.getName() !== CONFIG.SHEET || e.range.getRow() <= CONFIG.HEADER_ROW) return;
  var cols = findColumns_(sh);
  var watched = [cols.title, cols.status, cols.name];
  for (var c = e.range.getColumn(); c <= e.range.getLastColumn(); c++) {
    if (watched.indexOf(c) >= 0) {
      for (var r = e.range.getRow(); r <= e.range.getLastRow(); r++) {
        sh.getRange(r, cols.stamp).setValue(new Date().toISOString());
      }
      return;
    }
  }
}

/** シートの画面があればダイアログを出す。Apps Script の画面から実行したときは使えないので null */
function ui_() {
  try { return SpreadsheetApp.getUi(); } catch (e) { return null; }
}

function setup() {
  var ui = ui_();
  if (!token_()) {
    if (!ui) throw new Error('スクリプトに鍵が入っていません。アプリで「スクリプトをコピー」し直して貼り替えてください');
    var res = ui.prompt('同期の鍵', 'アプリの「会計」→「設定」→「スプレッドシート連携」で発行した鍵を貼ってください。', ui.ButtonSet.OK_CANCEL);
    if (res.getSelectedButton() !== ui.Button.OK || !res.getResponseText().trim()) return;
    PropertiesService.getScriptProperties().setProperty('SYNC_TOKEN', res.getResponseText().trim());
  }
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncNow') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncNow').timeBased().everyMinutes(15).create();
  syncNow();
  var msg = '設定しました。これから15分ごとに自動で同期します。';
  console.log(msg);
  if (ui) ui.alert(msg);
}

function syncNow() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    var token = token_();
    if (!token) throw new Error('鍵が登録されていません。メニュー「アプリ連携」→「初期設定」を実行してください');
    var sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET);
    if (!sh) throw new Error('シート「' + CONFIG.SHEET + '」が見つかりません');
    var cols = findColumns_(sh);
    var first = CONFIG.HEADER_ROW + 1;
    var n = Math.max(0, sh.getLastRow() - CONFIG.HEADER_ROW);
    var data = n ? sh.getRange(first, 1, n, sh.getLastColumn()).getValues() : [];
    var now = new Date().toISOString();

    // シート → アプリ
    var rows = [];
    var rowOf = {};
    data.forEach(function (row, i) {
      var sid = String(row[cols.sid - 1] || '').replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) {
        return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
      }).trim().toUpperCase();
      if (!/^\d{2}[A-Z]{1,2}\d{3,4}$/.test(sid)) return;
      var stamp = row[cols.stamp - 1];
      if (!stamp) { // 初めての同期：シートの内容を正とする
        stamp = now;
        sh.getRange(first + i, cols.stamp).setValue(stamp);
      }
      rowOf[sid] = { r: first + i, stamp: new Date(stamp) };
      rows.push({
        student_id: sid,
        name: String(row[cols.name - 1] || '').trim(),
        status: String(row[cols.status - 1] || '').trim(),
        titles: String(row[cols.title - 1] || '').split(/[,、，\n]/).map(function (t) { return t.trim(); }).filter(String),
        edited_at: new Date(stamp).toISOString(),
      });
    });

    var res = UrlFetchApp.fetch(CONFIG.SUPABASE_URL + '/rest/v1/rpc/sheet_sync', {
      method: 'post',
      contentType: 'application/json',
      headers: { apikey: CONFIG.PUBLISHABLE_KEY, Authorization: 'Bearer ' + CONFIG.PUBLISHABLE_KEY },
      payload: JSON.stringify({ p_token: token, p_rows: rows, p_domain: CONFIG.DOMAIN }),
      muteHttpExceptions: true,
    });
    var body = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() >= 300) throw new Error('同期に失敗しました：' + (body.message || res.getResponseCode()));

    // アプリ → シート
    sh.getRange(CONFIG.HEADER_ROW, cols.fee).setValue(body.fee_title ? body.fee_title + '（アプリ）' : CONFIG.FEE_HEADER);
    (body.members || []).forEach(function (m) {
      var at = rowOf[m.student_id];
      var titles = (m.titles || []).join(', ');
      if (!at) { // アプリで追加された部員はシートの最後に足す
        var r = sh.getLastRow() + 1;
        sh.getRange(r, cols.sid).setValue(m.student_id);
        sh.getRange(r, cols.name).setValue(m.name);
        sh.getRange(r, cols.status).setValue(m.status);
        sh.getRange(r, cols.title).setValue(titles);
        sh.getRange(r, cols.stamp).setValue(m.updated_at);
        sh.getRange(r, cols.fee).setValue(m.fee || '');
        return;
      }
      if (new Date(m.updated_at) > at.stamp) { // アプリで後から変えた
        sh.getRange(at.r, cols.status).setValue(m.status);
        sh.getRange(at.r, cols.title).setValue(titles);
        sh.getRange(at.r, cols.stamp).setValue(m.updated_at);
      }
      sh.getRange(at.r, cols.fee).setValue(m.fee || '');
    });
    var done = '追加 ' + body.added + '・更新 ' + body.updated + '・読み飛ばし ' + body.skipped;
    console.log('アプリと同期しました：' + done);
    SpreadsheetApp.getActive().toast(done, 'アプリと同期しました', 5);
  } catch (err) {
    console.error(err.message);
    try { SpreadsheetApp.getActive().toast(err.message, '同期できませんでした', 15); } catch (e) { /* 画面がないときは記録だけ */ }
    throw err;
  } finally {
    lock.releaseLock();
  }
}

function token_() {
  if (CONFIG.SYNC_TOKEN && CONFIG.SYNC_TOKEN.indexOf('__') !== 0) return CONFIG.SYNC_TOKEN;
  return PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN');
}

/** 見出しの文字から列番号を探す。同期用の列がなければ右端に作る */
function findColumns_(sh) {
  var head = sh.getRange(CONFIG.HEADER_ROW, 1, 1, sh.getLastColumn()).getValues()[0].map(function (v) { return String(v).trim(); });
  var find = function (label) {
    for (var i = 0; i < head.length; i++) if (head[i].indexOf(label) === 0) return i + 1;
    return 0;
  };
  var cols = { title: find(CONFIG.COL.title), status: find(CONFIG.COL.status), sid: find(CONFIG.COL.sid), name: find(CONFIG.COL.name) };
  Object.keys(cols).forEach(function (k) {
    if (!cols[k]) throw new Error('見出し「' + CONFIG.COL[k] + '」が ' + CONFIG.HEADER_ROW + ' 行目に見つかりません');
  });
  cols.stamp = find(CONFIG.STAMP_HEADER);
  if (!cols.stamp) { cols.stamp = head.length + 1; sh.getRange(CONFIG.HEADER_ROW, cols.stamp).setValue(CONFIG.STAMP_HEADER); head.push(CONFIG.STAMP_HEADER); }
  cols.fee = 0;
  for (var j = 0; j < head.length; j++) if (/（アプリ）$/.test(head[j]) && head[j] !== CONFIG.STAMP_HEADER) cols.fee = j + 1;
  if (!cols.fee) { cols.fee = head.length + 1; sh.getRange(CONFIG.HEADER_ROW, cols.fee).setValue(CONFIG.FEE_HEADER); }
  return cols;
}
