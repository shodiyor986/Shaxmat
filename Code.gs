/**
 * Royal Chess 3D — Google Apps Script backend
 * Deploy as Web App: Execute as Me; access Anyone.
 * Creates/uses a Google spreadsheet automatically.
 */
const APP_TITLE = "Royal Chess 3D";
const DB_PROPERTY = "ROYAL_CHESS_SHEET_ID";
const SPREADSHEET_ID = "1su64Or8g52oCaRfNc56NM6hsVoTpz8e0Vy7LEmSAP68";
const HEADERS = ["room","status","fen","players","updated","lastMove"];

function doGet(e) {
  const p = e && e.parameter ? e.parameter : {};
  const callback = String(p.callback || "");
  let result;
  try { result = handleRequest_(p); }
  catch (err) { result = {ok:false,error:String(err && err.message || err)}; }
  const json = JSON.stringify(result);
  if (callback && /^[A-Za-z_$][\w$]*$/.test(callback)) {
    return ContentService.createTextOutput(callback + "(" + json + ");")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function handleRequest_(p) {
  const action=String(p.action||"");
  const lock=LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet=db_();
    const rows=sheet.getDataRange().getValues();
    const find=(code)=>rows.findIndex((r,i)=>i>0 && String(r[0])===String(code));
    const user={id:String(p.userId||"guest"),name:String(p.userName||"Mehmon").slice(0,40)};
    if(action==="create") {
      const code=code_();
      sheet.appendRow([code,"waiting",START_FEN_,JSON.stringify([{...user,color:"w"}]),new Date(), ""]);
      return {ok:true,room:code,status:"waiting"};
    }
    if(action==="join") {
      const code=String(p.room||"").toUpperCase(), i=find(code);
      if(i<0) throw new Error("Bunday xona topilmadi.");
      const r=rows[i], players=parsePlayers_(r[3]);
      if(players.some(x=>x.id===user.id)) return state_(r,players,user.id);
      if(players.length>=2) throw new Error("Bu xona allaqachon to‘lgan.");
      players.push({...user,color:"b"});
      sheet.getRange(i+1,2,1,4).setValues([["playing",r[2],JSON.stringify(players),new Date()]]);
      return {ok:true,room:code,status:"playing"};
    }
    if(action==="random") {
      const waiting=rows.find((r,i)=>i>0 && r[1]==="waiting" && parsePlayers_(r[3]).length===1 && parsePlayers_(r[3])[0].id!==user.id);
      if(waiting) {
        const code=String(waiting[0]),i=find(code),players=parsePlayers_(waiting[3]);
        players.push({...user,color:"b"});
        sheet.getRange(i+1,2,1,4).setValues([["playing",waiting[2],JSON.stringify(players),new Date()]]);
        return {ok:true,room:code,status:"playing"};
      }
      const code=code_();
      sheet.appendRow([code,"waiting",START_FEN_,JSON.stringify([{...user,color:"w"}]),new Date(),""]);
      return {ok:true,room:code,status:"waiting"};
    }
    if(action==="state") {
      const i=find(p.room); if(i<0) throw new Error("Xona topilmadi yoki o‘chirilgan.");
      return state_(rows[i],parsePlayers_(rows[i][3]),user.id);
    }
    if(action==="move") {
      const i=find(p.room); if(i<0) throw new Error("Xona topilmadi.");
      const players=parsePlayers_(rows[i][3]);
      if(!players.some(x=>x.id===user.id)) throw new Error("Siz bu xonaning o‘yinchisi emassiz.");
      const fen=String(p.fen||"");
      if(fen.length>200) throw new Error("Yurish ma’lumoti noto‘g‘ri.");
      sheet.getRange(i+1,3).setValue(fen);
      sheet.getRange(i+1,5,1,2).setValues([[new Date(),String(p.move||"")]]);
      return {ok:true};
    }
    if(action==="leave") {
      const i=find(p.room); if(i<0) return {ok:true};
      const players=parsePlayers_(rows[i][3]).filter(x=>x.id!==user.id);
      sheet.getRange(i+1,2,1,3).setValues([[players.length?"finished":"finished",rows[i][2],JSON.stringify(players)]]);
      sheet.getRange(i+1,5).setValue(new Date());
      return {ok:true};
    }
    throw new Error("Noma’lum amal.");
  } finally { lock.releaseLock(); }
}
const START_FEN_="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
function db_() {
  const props=PropertiesService.getScriptProperties();
  let id=SPREADSHEET_ID || props.getProperty(DB_PROPERTY), ss;
  if(id) { try { ss=SpreadsheetApp.openById(id); } catch(e) {} }
  if(!ss) {
    throw new Error("Google Sheets bazasini ochib bo‘lmadi. Spreadsheet ID va Apps Script ruxsatlarini tekshiring.");
  }
  let sh=ss.getSheetByName("Rooms");
  if(!sh) { sh=ss.insertSheet("Rooms"); sh.appendRow(HEADERS); sh.setFrozenRows(1); }
  return sh;
}
function parsePlayers_(v) { try { const a=JSON.parse(String(v||"[]")); return Array.isArray(a)?a:[]; } catch(e) { return []; } }
function code_() { return Utilities.getUuid().replace(/-/g,"").slice(0,6).toUpperCase(); }
function state_(r,players,userId) {
  const me=players.find(x=>x.id===userId), opponent=players.find(x=>x.id!==userId);
  return {ok:true,room:String(r[0]),status:String(r[1]),fen:String(r[2]),players,
    color:me?me.color:"w",opponentName:opponent?opponent.name:"Raqib"};
}
function setup() { db_(); }
