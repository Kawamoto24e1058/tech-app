/**
 * テック部 会計アプリ ⇔ スプレッドシート「部員計算」の同期
 *
 * 置き場所：アプリの「会計」→「設定」→「スプレッドシート連携」の「スクリプトをコピー」で
 *   接続先と鍵が入ったものをコピーし、スプレッドシートの「拡張機能」→「Apps Script」に貼る。
 * 使い方：関数「setup」を1回だけ実行する（以後15分ごとに自動で同期）。
 *
 * 元のシートを崩さないための決まりごと
 *  - 「部員計算」タブで書き換えるのは「状態」「役職」のセルだけ（アプリで後から変えた人のみ）。
 *    列や行は足さない・消さない。入力規則に合わない値は書かずに記録だけ残す
 *  - 同期用の情報（シートで変えた時刻・部費の状況・シートにいない部員）は「アプリ同期」タブにまとめる
 *  - 名前はシートが正本。状態・役職は「後から変えた方」を採用。部費はアプリが正本
 *  - 電話番号・MBTI などは送らない（アプリに渡すのは 学籍番号・名前・状態・役職 だけ）
 */

var CONFIG = {
  SHEET: '部員計算',
  HEADER_ROW: 2,                 // 「役職」「状態」などが書いてある行
  SYNC_SHEET: 'アプリ同期',
  DOMAIN: 'andrew.ac.jp',
  SUPABASE_URL: '__SUPABASE_URL__',
  // 公開してよいキー（ブラウザのアプリにも入っているもの）。秘密の鍵ではない
  PUBLISHABLE_KEY: '__PUBLISHABLE_KEY__',
  // 同期の鍵。部長がアプリでコピーすると自動で入る（名簿と部費の同期にしか使えない）
  SYNC_TOKEN: '__SYNC_TOKEN__',
  COL: { title: '役職', status: '状態', sid: '学籍番号', name: '名前' },
};
var SYNC_HEAD = ['学籍番号', '名前', '状態（アプリ）', '役職（アプリ）', '部費', 'シートで変えた時刻', 'メモ'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('アプリ連携')
    .addItem('今すぐ同期', 'syncNow')
    .addItem('初期設定（自動同期を始める）', 'setup')
    .addToUi();
}

/** 「部員計算」の状態・役職・名前を手で変えたら、その人の「シートで変えた時刻」を記録する（単純トリガー） */
function onEdit(e) {
  var sh = e.range.getSheet();
  if (sh.getName() !== CONFIG.SHEET || e.range.getLastRow() <= CONFIG.HEADER_ROW) return;
  var cols = findColumns_(sh);
  var watched = [cols.title, cols.status, cols.name];
  var hit = false;
  for (var c = e.range.getColumn(); c <= e.range.getLastColumn(); c++) if (watched.indexOf(c) >= 0) hit = true;
  if (!hit) return;
  var store = syncSheet_();
  var stamps = readStamps_(store);
  var now = new Date().toISOString();
  for (var r = Math.max(e.range.getRow(), CONFIG.HEADER_ROW + 1); r <= e.range.getLastRow(); r++) {
    var sid = normSid_(sh.getRange(r, cols.sid).getValue());
    if (sid) stamps.map[sid] = now;
  }
  writeStamps_(store, stamps);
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
    if (!token) throw new Error('鍵が入っていません。アプリで「スクリプトをコピー」し直して貼り替えてください');
    var sh = SpreadsheetApp.getActive().getSheetByName(CONFIG.SHEET);
    if (!sh) throw new Error('シート「' + CONFIG.SHEET + '」が見つかりません');
    var cols = findColumns_(sh);
    var store = syncSheet_();
    var stamps = readStamps_(store);
    var first = CONFIG.HEADER_ROW + 1;
    var n = Math.max(0, sh.getLastRow() - CONFIG.HEADER_ROW);
    var width = Math.max(cols.title, cols.status, cols.sid, cols.name);
    var data = n ? sh.getRange(first, 1, n, width).getValues() : [];
    var now = new Date().toISOString();

    // シート → アプリ
    var rows = [];
    var rowOf = {};
    data.forEach(function (row, i) {
      var sid = normSid_(row[cols.sid - 1]);
      if (!sid || rowOf[sid]) return;
      if (!stamps.map[sid]) stamps.map[sid] = now; // 初めての同期：シートの内容を正とする
      rowOf[sid] = first + i;
      rows.push({
        student_id: sid,
        name: String(row[cols.name - 1] || '').trim(),
        status: String(row[cols.status - 1] || '').trim(),
        titles: String(row[cols.title - 1] || '').split(/[,、，\n]/).map(function (t) { return t.trim(); }).filter(String),
        edited_at: stamps.map[sid],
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

    // アプリ → 「部員計算」：アプリで後から変えた人の状態・役職だけ書き戻す
    var notes = {};
    (body.members || []).forEach(function (m) {
      var r = rowOf[m.student_id];
      if (!r) { notes[m.student_id] = 'シートにいません（入部届などでシートに追加してください）'; return; }
      if (new Date(m.updated_at) > new Date(stamps.map[m.student_id])) {
        var failed = [];
        if (!trySet_(sh.getRange(r, cols.status), m.status)) failed.push('状態');
        if (!trySet_(sh.getRange(r, cols.title), (m.titles || []).join(', '))) failed.push('役職');
        if (failed.length) notes[m.student_id] = failed.join('・') + 'をシートに書けませんでした（選択肢にない値）';
        stamps.map[m.student_id] = m.updated_at;
      }
    });

    // 「アプリ同期」タブを書き直す（このタブは手で編集しない）
    var out = (body.members || []).map(function (m) {
      return [m.student_id, m.name, m.status, (m.titles || []).join(', '), m.fee || '', stamps.map[m.student_id] || '', notes[m.student_id] || ''];
    });
    store.clearContents();
    store.getRange(1, 1, 1, SYNC_HEAD.length).setValues([SYNC_HEAD]);
    store.getRange(1, SYNC_HEAD.length + 1).setValue(body.fee_title ? '部費の欄は「' + body.fee_title + '」' : '');
    if (out.length) store.getRange(2, 1, out.length, SYNC_HEAD.length).setValues(out);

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

function normSid_(v) {
  var sid = String(v || '').replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) {
    return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
  }).trim().toUpperCase();
  return /^\d{2}[A-Z]{1,2}\d{3,4}$/.test(sid) ? sid : '';
}

/** 入力規則などで書けなければ false を返す（シートは変えない） */
function trySet_(range, value) {
  if (String(range.getValue()) === String(value)) return true;
  try { range.setValue(value); return true; } catch (e) { console.warn(range.getA1Notation() + '：' + e.message); return false; }
}

/** 「アプリ同期」タブ。なければ一番右に作る */
function syncSheet_() {
  var ss = SpreadsheetApp.getActive();
  return ss.getSheetByName(CONFIG.SYNC_SHEET) || ss.insertSheet(CONFIG.SYNC_SHEET, ss.getSheets().length);
}

function readStamps_(store) {
  var map = {};
  var last = store.getLastRow();
  if (last >= 2) {
    store.getRange(2, 1, last - 1, 6).getValues().forEach(function (r) {
      var sid = normSid_(r[0]);
      if (sid && r[5]) map[sid] = new Date(r[5]).toISOString();
    });
  }
  return { map: map };
}

function writeStamps_(store, stamps) {
  var last = store.getLastRow();
  var sids = last >= 2 ? store.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return normSid_(r[0]); }) : [];
  Object.keys(stamps.map).forEach(function (sid) {
    var i = sids.indexOf(sid);
    if (i < 0) { sids.push(sid); i = sids.length - 1; store.getRange(i + 2, 1).setValue(sid); }
    store.getRange(i + 2, 6).setValue(stamps.map[sid]);
  });
}

/** 見出しの文字から列番号を探す（読むだけ。列は足さない） */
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
  return cols;
}
