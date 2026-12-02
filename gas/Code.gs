// =====================================================
// 点呼記録簿 — Google Apps Script (Webアプリ)
// =====================================================
// 【セットアップ手順】
// 1. Googleスプレッドシートを新規作成
// 2. スプレッドシートのIDをコピー（URLの /d/XXXXX/edit の XXXXX 部分）
// 3. 下の SPREADSHEET_ID に貼り付け
// 4. GASエディタで「デプロイ」→「新しいデプロイ」
//    - 種類: ウェブアプリ
//    - 実行ユーザー: 自分
//    - アクセス: 全員
// 5. デプロイURLをアプリの設定画面に入力
// =====================================================

var SPREADSHEET_ID = 'ここにスプレッドシートIDを貼り付け';

// 登録済みドライバー（名前と車両番号の組み合わせ）
// 新しいドライバーを追加する場合はここに追記する
var ALLOWED_DRIVERS = [
  { name: '橋本且弥', vehicle: '6240' },
  { name: '清松竜也', vehicle: '6554' },
  { name: '森下富弘', vehicle: '7956' },
  { name: '山中伸一', vehicle: '6944' },
  { name: '清松賢弥', vehicle: '7735' },
  { name: '眞野克士', vehicle: '8538' }
];

// --- バリデーション ---
function validatePayload(data) {
  // 登録済みドライバーチェック（リストが空の場合はスキップ）
  if (ALLOWED_DRIVERS.length > 0) {
    var driverName = (data.name || '').trim();
    var vehicle = (data.vehicle || '').trim();
    var found = false;
    for (var i = 0; i < ALLOWED_DRIVERS.length; i++) {
      if (ALLOWED_DRIVERS[i].name === driverName && ALLOWED_DRIVERS[i].vehicle === vehicle) {
        found = true;
        break;
      }
    }
    if (!found) {
      return '未登録のドライバーです';
    }
  }

  // 年月日: 数値チェック
  var year = parseInt(data.year);
  var month = parseInt(data.month);
  var day = parseInt(data.day);
  if (isNaN(year) || year < 1 || year > 20) return '年の値が不正です';
  if (isNaN(month) || month < 1 || month > 12) return '月の値が不正です';
  if (isNaN(day) || day < 1 || day > 31) return '日の値が不正です';

  // 走行距離: 0〜999999
  if (data.beforeDistance) {
    var bDist = parseInt(data.beforeDistance);
    if (isNaN(bDist) || bDist < 0 || bDist > 999999) return '開始走行距離の値が不正です';
  }
  if (data.afterDistance) {
    var aDist = parseInt(data.afterDistance);
    if (isNaN(aDist) || aDist < 0 || aDist > 999999) return '修了走行距離の値が不正です';
  }

  // テキスト欄: 文字数制限
  if (data.deliveryArea && String(data.deliveryArea).length > 30) return areaLabel(year, month) + 'が長すぎます';
  if (data.endPoint && String(data.endPoint).length > 30) return '業務終了地点が長すぎます';
  if (data.beforeNote && String(data.beforeNote).length > 50) return '業務前備考が長すぎます';
  if (data.afterNote && String(data.afterNote).length > 50) return '業務後備考が長すぎます';
  if (data.beforeInspector && String(data.beforeInspector).length > 20) return '業務前点呼執行者名が長すぎます';
  if (data.afterInspector && String(data.afterInspector).length > 20) return '業務後点呼執行者名が長すぎます';

  // 時間: HH:MM形式チェック
  var timeRegex = /^\d{1,2}:\d{2}$/;
  if (data.beforeTime && !timeRegex.test(data.beforeTime)) return '業務前時間の形式が不正です';
  if (data.afterTime && !timeRegex.test(data.afterTime)) return '業務後時間の形式が不正です';

  return null; // OK
}

// 「配達エリア」を「業務開始地点」に切り替える月（令和8年12月）。app.js と揃えること
var START_POINT_FROM = { year: 8, month: 12 };

// F列の見出し。列の場所と保存する項目名（deliveryArea）は、切り替え後も同じ
function areaLabel(year, month) {
  var y = parseInt(year);
  var m = parseInt(month);
  var switched = y > START_POINT_FROM.year ||
    (y === START_POINT_FROM.year && m >= START_POINT_FROM.month);
  return switched ? '業務開始地点' : '配達エリア';
}

// 令和8年12月以降のシートで、F列の見出しが「配達エリア」のときだけ「業務開始地点」に直す
// （切り替え前のGASが作ったシート用。ほかの見出し・入力済みの値・11月までのシートは変えない）
function updateAreaHeader(sheet, rows, year, month) {
  var label = areaLabel(year, month);
  if (label === '配達エリア' || rows.length < 2) return;
  if (String(rows[1][5]).trim() === '配達エリア') sheet.getRange(2, 6).setValue(label);
}

// 最初からある列の数（A〜U）。位置で読み書きしているので、並びを変えたり途中に列を足したりしない
var BASE_COLS = 21;

// 業務終了地点の見出し。この文字で列を探すので、シート上で書き換えない
var END_POINT_HEADER = '業務終了地点';

// ヘッダー1行目（グループ）
var HEADER_ROW1 = [
  '月', '日', '曜',
  '業務前 点呼', '', '', '', '', '', '', '', '',
  '業務後 点呼', '', '', '', '', '', '', '', '', ''
];

// ヘッダー2行目（項目名）
function headerRow2(year, month) {
  return [
    '', '', '',
    '時間', '開始走行距離', areaLabel(year, month), 'アルコール\n検知器', '酒気帯び', '疾病・\n疲労等', '日常点検', '点呼\n執行者', '備考・その他\n必要な指示事項',
    '時間', '修了走行距離', '1日の\n走行距離', 'アルコール\n検知器', '酒気帯び', '疾病・\n疲労等', '車両の\n異常', '点呼\n執行者', '備考・その他\n必要な指示事項',
    END_POINT_HEADER
  ];
}

// 業務終了地点の列番号を返す（見つからなければ 0）
function findEndPointCol(rows) {
  if (rows.length < 2) return 0;
  for (var c = BASE_COLS; c < rows[1].length; c++) {
    if (String(rows[1][c]).trim() === END_POINT_HEADER) return c + 1;
  }
  return 0;
}

// 業務終了地点の列がない既存のシートに、列を足す（今ある見出しと列は変えない）
// ふだんはV列。V列以降に何か書いてあれば、消さないように、書いてある一番右の列の隣を使う
function addEndPointCol(sheet, rows) {
  var col = Math.max(rows[0].length, BASE_COLS) + 1;
  var maxCols = sheet.getMaxColumns();
  if (col > maxCols) sheet.insertColumnsAfter(maxCols, col - maxCols);

  sheet.getRange(1, col, 2, 1)
    .setBackground('#fde8d0').setFontWeight('bold').setFontSize(9)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true)
    .setBorder(true, true, true, true, true, true, '#333333', SpreadsheetApp.BorderStyle.SOLID);
  sheet.getRange(2, col).setValue(END_POINT_HEADER);
  sheet.setColumnWidth(col, 85);
  if (rows.length > 2) formatEndPointCells(sheet, 3, rows.length - 2, col);
  return col;
}

function formatEndPointCells(sheet, startRow, numRows, col) {
  sheet.getRange(startRow, col, numRows, 1)
    .setBorder(true, true, true, true, true, true, '#cccccc', SpreadsheetApp.BorderStyle.SOLID)
    .setHorizontalAlignment('center')
    .setFontSize(9)
    .setBackground('#fef5ed')
    .setNumberFormat('@'); // 「1-2-3」などが日付に変わらないよう、文字のまま扱う
}

// 時刻セルの表示（8:05、16:13:00、午後 4:13、4:13 PM など）を HH:MM にそろえる
// 時刻として読めないときは、そのまま返す（アプリ側で取り込まずに知らせる）
function toHHMM(text) {
  var s = String(text || '').trim();
  var m = s.match(/^(午前|午後)?\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if (!m) return s;

  var h = parseInt(m[2], 10);
  var half = (m[1] || m[4] || '').toUpperCase();
  if ((half === '午後' || half === 'PM') && h < 12) h += 12;
  if ((half === '午前' || half === 'AM') && h === 12) h = 0;
  if (h > 23 || parseInt(m[3], 10) > 59) return s;
  return ('0' + h).slice(-2) + ':' + m[3];
}

function formatNewSheet(sheet, driverName, year, month) {
  // --- タイトル情報をシート上部に表示しない（シート名で判別） ---

  // --- ヘッダー1行目: グループ見出し ---
  // 「日」「曜」「月」を結合（縦2行）
  sheet.getRange(1, 1, 2, 1).merge().setBackground('#e8e8e8').setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('middle');
  sheet.getRange(1, 2, 2, 1).merge().setBackground('#e8e8e8').setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('middle');
  sheet.getRange(1, 3, 2, 1).merge().setBackground('#e8e8e8').setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('middle');

  // 「業務前 点呼」を結合（D1:L1）
  sheet.getRange(1, 4, 1, 9).merge().setBackground('#dce8f7').setFontWeight('bold').setHorizontalAlignment('center');

  // 「業務後 点呼」を結合（M1:V1）
  sheet.getRange(1, 13, 1, 10).merge().setBackground('#fde8d0').setFontWeight('bold').setHorizontalAlignment('center');

  // --- ヘッダー2行目: 項目名の背景色 ---
  sheet.getRange(2, 4, 1, 9).setBackground('#dce8f7').setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);
  sheet.getRange(2, 13, 1, 10).setBackground('#fde8d0').setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true);

  // --- 全ヘッダーに罫線 ---
  sheet.getRange(1, 1, 2, BASE_COLS + 1).setBorder(true, true, true, true, true, true, '#333333', SpreadsheetApp.BorderStyle.SOLID);

  // --- 列幅設定 ---
  sheet.setColumnWidth(1, 30);   // 月
  sheet.setColumnWidth(2, 30);   // 日
  sheet.setColumnWidth(3, 30);   // 曜
  sheet.setColumnWidth(4, 50);   // 時間(前)
  sheet.setColumnWidth(5, 85);   // 開始走行距離
  sheet.setColumnWidth(6, 75);   // 配達エリア（令和8年12月から業務開始地点）
  sheet.setColumnWidth(7, 65);   // アルコール検知器(前)
  sheet.setColumnWidth(8, 55);   // 酒気帯び(前)
  sheet.setColumnWidth(9, 55);   // 疾病・疲労(前)
  sheet.setColumnWidth(10, 60);  // 日常点検
  sheet.setColumnWidth(11, 50);  // 点呼執行者(前)
  sheet.setColumnWidth(12, 95);  // 備考・その他必要な指示事項(前)
  sheet.setColumnWidth(13, 50);  // 時間(後)
  sheet.setColumnWidth(14, 85);  // 修了走行距離
  sheet.setColumnWidth(15, 60);  // 1日走行距離
  sheet.setColumnWidth(16, 65);  // アルコール検知器(後)
  sheet.setColumnWidth(17, 55);  // 酒気帯び(後)
  sheet.setColumnWidth(18, 55);  // 疾病・疲労(後)
  sheet.setColumnWidth(19, 55);  // 車両の異常
  sheet.setColumnWidth(20, 50);  // 点呼執行者(後)
  sheet.setColumnWidth(21, 95);  // 備考・その他必要な指示事項(後)
  sheet.setColumnWidth(22, 85);  // 業務終了地点

  // --- 行の高さ ---
  sheet.setRowHeight(1, 28);
  sheet.setRowHeight(2, 40);

  // --- 2行目を固定 ---
  sheet.setFrozenRows(2);

  // --- フォントサイズ ---
  sheet.getRange(1, 1, 2, BASE_COLS + 1).setFontSize(9);
}

// A〜U列の書式。業務終了地点の列は formatEndPointCells で整える
function formatDataRow(sheet, rowNum) {
  var range = sheet.getRange(rowNum, 1, 1, BASE_COLS);
  range.setBorder(true, true, true, true, true, true, '#cccccc', SpreadsheetApp.BorderStyle.SOLID);
  range.setHorizontalAlignment('center');
  range.setFontSize(9);
  // 業務前セル（D〜L）に薄い青背景
  sheet.getRange(rowNum, 4, 1, 9).setBackground('#eef4fb');
  // 業務後セル（M〜U）に薄いオレンジ背景
  sheet.getRange(rowNum, 13, 1, 9).setBackground('#fef5ed');
}

function prefillAllDays(sheet, year, month) {
  var weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  var westernYear = parseInt(year) + 2018;
  var daysInMonth = new Date(westernYear, parseInt(month), 0).getDate();

  for (var d = 1; d <= daysInMonth; d++) {
    var dateObj = new Date(westernYear, parseInt(month) - 1, d);
    var wdIndex = dateObj.getDay();
    var row = [month, d, weekdays[wdIndex], '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''];
    sheet.appendRow(row);
    var rowNum = sheet.getLastRow();
    formatDataRow(sheet, rowNum);

    // 日曜は赤、土曜は青
    if (wdIndex === 0) {
      sheet.getRange(rowNum, 1, 1, 3).setFontColor('#cc0000');
    } else if (wdIndex === 6) {
      sheet.getRange(rowNum, 1, 1, 3).setFontColor('#1a73e8');
    }
  }

  // 業務終了地点（新しいシートではV列）
  formatEndPointCells(sheet, 3, daysInMonth, BASE_COLS + 1);
}

// --- データ読み取り（サーバーから復元用） ---
function doGet(e) {
  try {
    var name = (e.parameter.name || '').trim();
    var vehicle = (e.parameter.vehicle || '').trim();
    var year = e.parameter.year;
    var month = e.parameter.month;

    // ドライバー認証
    if (ALLOWED_DRIVERS.length > 0) {
      var found = false;
      for (var i = 0; i < ALLOWED_DRIVERS.length; i++) {
        if (ALLOWED_DRIVERS[i].name === name && ALLOWED_DRIVERS[i].vehicle === vehicle) {
          found = true;
          break;
        }
      }
      if (!found) {
        return ContentService.createTextOutput(
          JSON.stringify({ status: 'error', message: '未登録のドライバーです' })
        ).setMimeType(ContentService.MimeType.JSON);
      }
    }

    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    var sheetName = name + '_R' + year + '年' + month + '月';
    var sheet = ss.getSheetByName(sheetName);

    if (!sheet) {
      return ContentService.createTextOutput(
        JSON.stringify({ status: 'ok', records: {} })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    var range = sheet.getDataRange();
    var rows = range.getValues();
    // シートに表示されている文字。時刻は getValues だと 1899年の日付になるため、こちらを使う
    var shown = range.getDisplayValues();
    var endCol = findEndPointCol(rows);
    var records = {};

    // 3行目以降がデータ（1行目: グループヘッダー、2行目: 項目ヘッダー）
    for (var i = 2; i < rows.length; i++) {
      var day = String(rows[i][1]);
      if (!day || day === '') continue;

      // データが全て空の行はスキップ
      var hasData = false;
      for (var c = 3; c < BASE_COLS; c++) {
        if (rows[i][c] !== '' && rows[i][c] !== null && rows[i][c] !== undefined) {
          hasData = true;
          break;
        }
      }
      if (endCol && shown[i][endCol - 1] !== '') hasData = true;
      if (!hasData) continue;

      var key = year + '-' + month + '-' + day;
      records[key] = {
        beforeTime: toHHMM(shown[i][3]),
        beforeDistance: String(rows[i][4] || ''),
        deliveryArea: String(rows[i][5] || ''),
        beforeAlcohol: String(rows[i][6] || ''),
        beforeDrinking: String(rows[i][7] || ''),
        beforeHealth: String(rows[i][8] || ''),
        beforeInspection: String(rows[i][9] || ''),
        beforeInspector: String(rows[i][10] || ''),
        beforeNote: String(rows[i][11] || ''),
        afterTime: toHHMM(shown[i][12]),
        afterDistance: String(rows[i][13] || ''),
        afterAlcohol: String(rows[i][15] || ''),
        afterDrinking: String(rows[i][16] || ''),
        afterHealth: String(rows[i][17] || ''),
        afterVehicle: String(rows[i][18] || ''),
        afterInspector: String(rows[i][19] || ''),
        afterNote: String(rows[i][20] || '')
      };
      // 列がないシートでは項目ごと返さない（端末にある終了地点を空で上書きしないため）
      if (endCol) records[key].endPoint = shown[i][endCol - 1];
    }

    return ContentService.createTextOutput(
      JSON.stringify({ status: 'ok', records: records })
    ).setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'error', message: err.toString() })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}

function doPost(e) {
  try {
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    var data = JSON.parse(e.postData.contents);

    // バリデーション
    var validationError = validatePayload(data);
    if (validationError) {
      return ContentService.createTextOutput(
        JSON.stringify({ status: 'error', message: validationError })
      ).setMimeType(ContentService.MimeType.JSON);
    }

    // シート名: ドライバー名_R{年}年{月}月
    var driverName = data.name || '名前未設定';
    var sheetName = driverName + '_R' + data.year + '年' + data.month + '月';

    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      sheet.appendRow(HEADER_ROW1);
      sheet.appendRow(headerRow2(data.year, data.month));
      formatNewSheet(sheet, driverName, data.year, data.month);
      prefillAllDays(sheet, data.year, data.month);
    }

    // 既存行を検索（日が一致する行を更新）
    var rows = sheet.getDataRange().getValues();
    var targetRow = -1;
    for (var i = 2; i < rows.length; i++) {
      if (String(rows[i][1]) === String(data.day)) {
        targetRow = i + 1;
        break;
      }
    }

    // 1日走行距離を計算
    var beforeDist = parseInt(data.beforeDistance) || 0;
    var afterDist = parseInt(data.afterDistance) || 0;
    var dailyDist = (beforeDist > 0 && afterDist > 0 && afterDist >= beforeDist)
      ? (afterDist - beforeDist) : '';

    // 曜日を計算
    var weekdays = ['日', '月', '火', '水', '木', '金', '土'];
    var westernYear = parseInt(data.year) + 2018;
    var dateObj = new Date(westernYear, parseInt(data.month) - 1, parseInt(data.day));
    var wdIndex = dateObj.getDay();
    var wdName = weekdays[wdIndex];

    var rowData = [
      data.month,
      data.day,
      wdName,
      data.beforeTime || '',
      data.beforeDistance || '',
      data.deliveryArea || '',
      data.beforeAlcohol || '',
      data.beforeDrinking || '',
      data.beforeHealth || '',
      data.beforeInspection || '',
      data.beforeInspector || '',
      data.beforeNote || '',
      data.afterTime || '',
      data.afterDistance || '',
      dailyDist,
      data.afterAlcohol || '',
      data.afterDrinking || '',
      data.afterHealth || '',
      data.afterVehicle || '',
      data.afterInspector || '',
      data.afterNote || ''
    ];

    var rowIndex;
    if (targetRow > 0) {
      sheet.getRange(targetRow, 1, 1, rowData.length).setValues([rowData]);
      rowIndex = targetRow;
    } else {
      sheet.appendRow(rowData);
      rowIndex = sheet.getLastRow();
    }

    formatDataRow(sheet, rowIndex);

    updateAreaHeader(sheet, rows, data.year, data.month);

    // 業務終了地点は、届いたときだけ書く
    // （v24以前のアプリは送ってこないので、書くと入力済みの終了地点が消えてしまう）
    if (data.endPoint !== undefined && data.endPoint !== null) {
      var endCol = findEndPointCol(rows);
      if (!endCol && data.endPoint !== '') endCol = addEndPointCol(sheet, rows);
      if (endCol) {
        formatEndPointCells(sheet, rowIndex, 1, endCol);
        sheet.getRange(rowIndex, endCol).setValue(String(data.endPoint));
      }
    }

    // 日曜は赤、土曜は青
    if (wdIndex === 0) {
      sheet.getRange(rowIndex, 1, 1, 3).setFontColor('#cc0000');
    } else if (wdIndex === 6) {
      sheet.getRange(rowIndex, 1, 1, 3).setFontColor('#1a73e8');
    }

    return ContentService.createTextOutput(
      JSON.stringify({ status: 'ok' })
    ).setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ status: 'error', message: err.toString() })
    ).setMimeType(ContentService.MimeType.JSON);
  }
}
