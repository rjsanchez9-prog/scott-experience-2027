/**
 * SCOTT Experience 2027 - backend de reservas (Google Apps Script)
 *
 * Flujo:
 *   1. La web envia la reserva  -> se guarda como PENDIENTE y retiene las bicis HOLD_MINUTES minutos.
 *   2. El participante recibe un email con un enlace a la pagina de gestion (reserva.html).
 *   3. Alli pulsa "Confirmar" -> CONFIRMADA. Si no confirma a tiempo, la reserva caduca y la bici se libera.
 *   4. Desde el mismo enlace puede cancelar (CANCELADA) y la bici queda libre.
 * Controla el stock por sesion/modelo/talla en el servidor (sin sobreventa).
 * Instrucciones paso a paso: ../DEPLOY.md
 *
 * Nota: el runtime del proyecto es el antiguo (Rhino): codigo ES5 (var, function), sin flechas ni plantillas.
 */

// ===== CONFIGURACION (editar) =====
var ORGANIZER_EMAIL = 'CAMBIAR@tu-dominio.com';   // recibe aviso de cada reserva confirmada o cancelada
var SENDER_NAME     = 'SCOTT Experience 2027';
var SHEET_NAME      = 'Reservas';
var SPREADSHEET_ID  = '';   // vacio = script creado desde Extensiones > Apps Script de la propia hoja; si el script es independiente, pon aqui el ID de la hoja
var MANAGE_URL      = 'https://rjsanchez9-prog.github.io/scott-experience-2027/reserva.html';   // pagina de confirmar / cancelar
var WAIVER_URL      = 'https://rjsanchez9-prog.github.io/scott-experience-2027/assets/docs/descargo-v2-2027.docx';   // copia del texto aceptado (se envia en el email)
var WAIVER_VERSION  = 'v2-2027';   // v2: duracion 1 h - 1 h 30 min (cambiar tambien en js/config.js)

var HOLD_MINUTES            = 30;   // tiempo que se retiene la bici hasta confirmar por email
var MIN_FILL_SECONDS        = 8;    // una persona tarda mas que esto en rellenar el formulario (anti-bots)
var MAX_PENDING_PER_EMAIL   = 3;    // reservas pendientes de confirmar a la vez por email
var MAX_NEW_HOLDS_PER_10MIN = 40;   // tope global de reservas nuevas cada 10 min (freno a oleadas de bots)
var MAX_ACTIVE_PER_EMAIL    = 6;    // reservas confirmadas a la vez por email (una pareja o familia puede compartir correo)

// Recordatorio: un email a cada reserva confirmada cuando faltan REMINDER_HOURS horas para su test.
// Solo recuerda y ofrece cancelar: NUNCA cancela nada por su cuenta, tampoco si el participante no responde.
var REMINDER_HOURS          = 72;   // cuanto antes del test se envia
var REMINDER_MIN_LEAD_HOURS = 2;    // si faltan menos horas que esto ya no se envia
var REMINDER_MAX_PER_RUN    = 30;   // tope por ejecucion (cada hora); el resto sale en la siguiente

// false: la reserva queda CONFIRMADA nada mas enviarla y el participante recibe UN solo email (confirmacion, con enlace para cancelar).
// true : la reserva queda PENDIENTE y el participante debe validar el enlace del email antes de HOLD_MINUTES (mas proteccion anti-bots).
var REQUIRE_EMAIL_CONFIRMATION = false;

// Coordinador de cada tienda: recibe copia de las reservas (y cancelaciones) de sus tests.
// Clave = nombre de tienda tal y como aparece en SESSIONS. Se rellena SOLO en la copia desplegada en Google
// (los correos de terceros no se publican en el repositorio).
var STORE_COORDINATORS = {};

// Interruptor de los avisos a coordinadores. Mientras la version no sea definitiva debe estar en false: las reservas y
// cancelaciones (reales o de prueba) NO se copian a los coordinadores. Poner true solo cuando se de la version por cerrada.
var NOTIFY_COORDINATORS = true;

// Dias cuyas reservas AUN NO estan abiertas (fecha yyyy-MM-dd). La web los muestra como "Proximamente" y el servidor rechaza cualquier reserva de ese dia.
// Para abrirlos: quitar la fecha (dejar {}), guardar y publicar una VERSION NUEVA de la implementacion. No hace falta tocar la web.
var BLOCKED_DATES = { '2026-12-13': true };   // Bike Philosophy (Malaga), domingo 13: bloqueado hasta nuevo aviso
// ==================================

// <STOCK-BEGIN> generado por tools/build_data.py
var STOCK = {"mtb-team-issue-carbon-black": {"S": 1, "M": 6, "XL": 1}, "mtb-world-cup-evo-rush-white-carbon-black": {"S": 1, "M": 1}, "mtb-world-cup-cumulus-white-carbon-black": {"L": 2}, "gravel-20-watery-black": {"XS": 1, "S": 1, "M": 3, "L": 1, "XL": 1}, "gravel-20-mojito-green": {"M": 1}, "gravel-10-lupine-grey": {"M": 1}};
var BIKES = {"mtb-team-issue-carbon-black": {"type": "mtb", "label": "Spark RC Team Issue · Carbon Black", "img": "team-issue-carbon-black.jpg"}, "mtb-world-cup-evo-rush-white-carbon-black": {"type": "mtb", "label": "Spark RC World Cup EVO · Rush White / Carbon Black", "img": "world-cup-evo-rush-white.jpg"}, "mtb-world-cup-cumulus-white-carbon-black": {"type": "mtb", "label": "Spark RC World Cup · Cumulus White / Carbon Black", "img": "world-cup-cumulus-white.jpg"}, "gravel-20-watery-black": {"type": "gravel", "label": "Addict Gravel 20 · Watery Black", "img": "gravel-20-watery-black.jpg"}, "gravel-20-mojito-green": {"type": "gravel", "label": "Addict Gravel 20 · Mojito Green", "img": "gravel-20-mojito-green.jpg"}, "gravel-10-lupine-grey": {"type": "gravel", "label": "Addict Gravel 10 · Lupine Grey", "img": "gravel-10-lupine-grey.jpg"}};
var STORE_LOGOS = {"Special Bikes": {"img": "assets/img/stores/special-bikes.png", "bg": "#ffffff"}, "Bike Philosophy": {"img": "assets/img/stores/bike-philosophy.png", "bg": "#000000"}, "Córdoba Bike": {"img": "assets/img/stores/cordoba-bike.png", "bg": "#000000"}, "Kanina Bikes Andújar": {"img": "assets/img/stores/kanina-bikes.png", "bg": "#ffffff"}};
var SESSIONS = {"2026-12-11_algeciras_mtb_0930": {"type": "mtb", "date": "2026-12-11", "city": "Algeciras", "store": "Special Bikes", "start": "09:30", "end": "11:00", "arrive": "09:00", "map": "https://maps.app.goo.gl/Sm2qDsy3iYJcYGqA6"}, "2026-12-11_algeciras_gravel_1130": {"type": "gravel", "date": "2026-12-11", "city": "Algeciras", "store": "Special Bikes", "start": "11:30", "end": "13:00", "arrive": "11:00", "map": "https://maps.app.goo.gl/Sm2qDsy3iYJcYGqA6"}, "2026-12-12_malaga_mtb_1000": {"type": "mtb", "date": "2026-12-12", "city": "Málaga", "store": "Bike Philosophy", "start": "10:00", "end": "11:30", "arrive": "09:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-12_malaga_gravel_1000": {"type": "gravel", "date": "2026-12-12", "city": "Málaga", "store": "Bike Philosophy", "start": "10:00", "end": "11:30", "arrive": "09:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-12_malaga_mtb_1200": {"type": "mtb", "date": "2026-12-12", "city": "Málaga", "store": "Bike Philosophy", "start": "12:00", "end": "13:30", "arrive": "11:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-12_malaga_gravel_1200": {"type": "gravel", "date": "2026-12-12", "city": "Málaga", "store": "Bike Philosophy", "start": "12:00", "end": "13:30", "arrive": "11:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-12_malaga_mtb_1500": {"type": "mtb", "date": "2026-12-12", "city": "Málaga", "store": "Bike Philosophy", "start": "15:00", "end": "16:30", "arrive": "14:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-12_malaga_gravel_1500": {"type": "gravel", "date": "2026-12-12", "city": "Málaga", "store": "Bike Philosophy", "start": "15:00", "end": "16:30", "arrive": "14:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-13_malaga_mtb_1000": {"type": "mtb", "date": "2026-12-13", "city": "Málaga", "store": "Bike Philosophy", "start": "10:00", "end": "11:00", "arrive": "09:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-13_malaga_gravel_1000": {"type": "gravel", "date": "2026-12-13", "city": "Málaga", "store": "Bike Philosophy", "start": "10:00", "end": "11:00", "arrive": "09:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-13_malaga_mtb_1130": {"type": "mtb", "date": "2026-12-13", "city": "Málaga", "store": "Bike Philosophy", "start": "11:30", "end": "12:30", "arrive": "11:00", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-13_malaga_gravel_1130": {"type": "gravel", "date": "2026-12-13", "city": "Málaga", "store": "Bike Philosophy", "start": "11:30", "end": "12:30", "arrive": "11:00", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-13_malaga_mtb_1300": {"type": "mtb", "date": "2026-12-13", "city": "Málaga", "store": "Bike Philosophy", "start": "13:00", "end": "14:00", "arrive": "12:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-13_malaga_gravel_1300": {"type": "gravel", "date": "2026-12-13", "city": "Málaga", "store": "Bike Philosophy", "start": "13:00", "end": "14:00", "arrive": "12:30", "map": "https://maps.app.goo.gl/jEWQp1VuHFSCoQHi9"}, "2026-12-14_cordoba_mtb_0930": {"type": "mtb", "date": "2026-12-14", "city": "Córdoba", "store": "Córdoba Bike", "start": "09:30", "end": "11:00", "arrive": "09:00", "map": "https://maps.app.goo.gl/A6LpH7HkqhRABzZA7"}, "2026-12-14_cordoba_gravel_1130": {"type": "gravel", "date": "2026-12-14", "city": "Córdoba", "store": "Córdoba Bike", "start": "11:30", "end": "13:00", "arrive": "11:00", "map": "https://maps.app.goo.gl/A6LpH7HkqhRABzZA7"}, "2026-12-15_andujar_mtb_0930": {"type": "mtb", "date": "2026-12-15", "city": "Andújar", "store": "Kanina Bikes Andújar", "start": "09:30", "end": "11:00", "arrive": "09:00", "map": "https://maps.app.goo.gl/7miXMEmDyBrKGWtb8"}, "2026-12-15_andujar_gravel_1130": {"type": "gravel", "date": "2026-12-15", "city": "Andújar", "store": "Kanina Bikes Andújar", "start": "11:30", "end": "13:00", "arrive": "11:00", "map": "https://maps.app.goo.gl/7miXMEmDyBrKGWtb8"}};
// <STOCK-END>

var HEADERS = ['Fecha registro', 'Referencia', 'Fecha test', 'Hora', 'Ciudad', 'Tienda', 'Test', 'Modelo',
  'Talla', 'Nombre', 'Apellidos', 'DNI/NIE/Pasaporte', 'Fecha nacimiento', 'Telefono', 'Email',
  'Contacto emergencia', 'Telefono emergencia', 'Descargo aceptado', 'Version descargo', 'Firma (nombre)',
  'Fecha/hora aceptacion', 'Tratamiento datos aceptado', 'Estado', 'Token', 'Caduca (ms)', 'Ultimo cambio de estado',
  'Peso (kg)', 'Altura sillin (cm)', 'Recordatorio 72h'];
var COL_REF = 1, COL_EMAIL = 14, COL_DOC = 11, COL_ESTADO = 22, COL_TOKEN = 23, COL_CADUCA = 24, COL_PESO = 26, COL_SILLIN = 27, COL_REMIND = 28;   // indices 0-based en la fila

var _sheet = null;
function getSheet_() {
  if (_sheet) return _sheet;
  var ss = SPREADSHEET_ID ? SpreadsheetApp.openById(SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (sh && sh.getMaxColumns() < HEADERS.length) sh.insertColumnsAfter(sh.getMaxColumns(), HEADERS.length - sh.getMaxColumns());
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    if (sh.getMaxColumns() < HEADERS.length) sh.insertColumnsAfter(sh.getMaxColumns(), HEADERS.length - sh.getMaxColumns());
    // Todo como texto: evita que Sheets convierta "2026-12-11" en fecha y rompa el control de stock
    sh.getRange(1, 1, sh.getMaxRows(), HEADERS.length).setNumberFormat('@');
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  } else {
    // Hoja creada con una version anterior: anade las columnas nuevas (Token, Caduca, Ultimo cambio)
    var hdr = sh.getRange(1, 1, 1, HEADERS.length).getValues()[0];
    if (String(hdr[HEADERS.length - 1]) !== HEADERS[HEADERS.length - 1]) {
      sh.getRange(1, 24, sh.getMaxRows(), HEADERS.length - 23).setNumberFormat('@');
      sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
      sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    }
  }
  _sheet = sh;
  return sh;
}

// Todas las filas de datos con su numero de fila en la hoja
function allRows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) out.push({ n: i + 2, r: vals[i] });
  return out;
}

function expMs_(r) { return Number(r[COL_CADUCA]) || 0; }

// Una fila ocupa stock si esta CONFIRMADA o si es PENDIENTE y aun no ha caducado
function rowActive_(r, nowMs) {
  var st = String(r[COL_ESTADO]);
  if (st === 'CONFIRMADA') return true;
  if (st === 'PENDIENTE') return expMs_(r) > nowMs;
  return false;
}

// Cuenta bicis ocupadas por clave "sesion|bici|talla" (opcionalmente ignorando una referencia)
function countBooked_(rows, nowMs, excludeRef) {
  var booked = {};
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i].r;
    if (!rowActive_(r, nowMs)) continue;
    if (excludeRef && String(r[COL_REF]) === excludeRef) continue;
    var key = sid_(r[2], r[4], r[6], r[3]) + '|' + findBikeId_(r[7]) + '|' + r[8];
    booked[key] = (booked[key] || 0) + 1;
  }
  return booked;
}

// Id de sesion a partir de una fila de la hoja: fecha_ciudad_tipo_HHMM  (p. ej. 2026-12-12_malaga_mtb_1500)
function sid_(date, city, type, hora) {
  var hhmm = String(hora).slice(0, 5).replace(':', '');
  return txt_(date) + '_' + slug_(city) + '_' + type + '_' + hhmm;
}

// Sheets puede devolver "2026-12-15" como objeto Date: lo normalizamos siempre a texto yyyy-MM-dd
function txt_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, 'Europe/Madrid', 'yyyy-MM-dd');
  return String(v);
}

// Minusculas, sin tildes y sin espacios repetidos: para comparar nombres y documentos
function fold_(s) {
  return String(s).toLowerCase().replace(/[áàäâ]/g, 'a').replace(/[éèëê]/g, 'e').replace(/[íìïî]/g, 'i')
    .replace(/[óòöô]/g, 'o').replace(/[úùüû]/g, 'u').replace(/ñ/g, 'n').replace(/ç/g, 'c').replace(/\s+/g, ' ').trim();
}
function docKey_(s) { return fold_(s).replace(/[^a-z0-9]/g, ''); }

function slug_(s) {
  return String(s).toLowerCase().replace(/[áàä]/g, 'a').replace(/[éèë]/g, 'e').replace(/[íìï]/g, 'i')
    .replace(/[óòö]/g, 'o').replace(/[úùü]/g, 'u').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function findBikeId_(label) {
  for (var id in BIKES) { if (BIKES[id].label === label) return id; }
  return label;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function nowText_() { return Utilities.formatDate(new Date(), 'Europe/Madrid', 'yyyy-MM-dd HH:mm:ss'); }

function setState_(sh, n, estado, caducaMs) {
  sh.getRange(n, COL_ESTADO + 1).setValue(estado);
  sh.getRange(n, COL_CADUCA + 1).setValue(caducaMs == null ? '' : String(caducaMs));
  sh.getRange(n, 26).setValue(nowText_());
}

// Filas de una referencia (todas las pruebas de una misma reserva)
function rowsOfRef_(rows, ref) {
  var mine = [];
  for (var i = 0; i < rows.length; i++) if (String(rows[i].r[COL_REF]) === ref) mine.push(rows[i]);
  return mine;
}

// CANCELADA > CONFIRMADA > EXPIRADA > PENDIENTE
function refState_(mine, nowMs) {
  var allConf = true, anyExp = false;
  for (var i = 0; i < mine.length; i++) {
    var st = String(mine[i].r[COL_ESTADO]);
    if (st === 'CANCELADA') return 'CANCELADA';
    if (st !== 'CONFIRMADA') allConf = false;
    if (st === 'EXPIRADA' || (st === 'PENDIENTE' && expMs_(mine[i].r) <= nowMs)) anyExp = true;
  }
  if (allConf) return 'CONFIRMADA';
  return anyExp ? 'EXPIRADA' : 'PENDIENTE';
}

function itemsOf_(mine) {
  var out = [];
  for (var i = 0; i < mine.length; i++) {
    var r = mine[i].r, sid = sid_(r[2], r[4], r[6], r[3]), s = SESSIONS[sid] || {};
    out.push({ type: r[6], date: txt_(r[2]), start: s.start || String(r[3]).slice(0, 5), end: s.end || String(r[3]).slice(6, 11),
      arrive: s.arrive || '', store: r[5], city: r[4], map: s.map || '', bike: r[7], size: r[8] });
  }
  return out;
}

function linesOf_(items) {
  var lines = [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    lines.push((it.type === 'mtb' ? 'MTB' : 'Gravel') + ' · ' + it.date + ' ' + it.start + '-' + it.end + ' · ' + it.store + ' (' + it.city + ')\n   Ubicacion: ' + it.map +
      '\n   Presentate a las ' + it.arrive + ' (30 minutos antes del inicio)\n   ' + it.bike + ' · talla ' + it.size);
  }
  return lines.join('\n\n');
}

function manageLink_(ref, token) { return MANAGE_URL + '?ref=' + encodeURIComponent(ref) + '&t=' + encodeURIComponent(token); }

function sendVerification_(email, nombre, ref, token, expMs, items) {
  var until = Utilities.formatDate(new Date(expMs), 'Europe/Madrid', 'HH:mm');
  var body = 'Hola ' + nombre + ',\n\nUn ultimo paso: confirma tu reserva del SCOTT Experience 2027 (ref. ' + ref + ').\n\n' + linesOf_(items) +
    '\n\nPULSA AQUI PARA CONFIRMAR (tienes hasta las ' + until + ', hora de Espana):\n' + manageLink_(ref, token) +
    '\n\nSi no confirmas a tiempo, la bicicleta se libera automaticamente para otras personas. Si no has hecho tu esta reserva, ignora este mensaje: no se confirmara.' +
    '\n\nDescargo de responsabilidad aceptado (' + WAIVER_VERSION + '): ' + WAIVER_URL +
    '\n\nRecuerda: llega 30 minutos antes del inicio de tu test. El test dura entre 1 h y 1 h 30 min. El casco es obligatorio y sin el no podras participar. Lleva tu DNI/NIE/pasaporte.' +
    '\nPara cancelar mas adelante, usa este mismo enlace.\n\nNos vemos en la ruta,\n' + SENDER_NAME;
  MailApp.sendEmail({ to: email, subject: 'Confirma tu reserva · SCOTT Experience 2027 · ' + ref, body: body, htmlBody: verificationHtml_(nombre, ref, token, until, items), name: SENDER_NAME, replyTo: ORGANIZER_EMAIL });
}

// Email unico de confirmacion al participante (modo REQUIRE_EMAIL_CONFIRMATION = false): detalle + enlace para cancelar
function sendConfirmation_(email, nombre, ref, token, items) {
  var body = 'Hola ' + nombre + ',\n\nTu reserva para el SCOTT Experience 2027 esta CONFIRMADA (ref. ' + ref + ').\n\n' + linesOf_(items) +
    '\n\nDescargo de responsabilidad aceptado (' + WAIVER_VERSION + '): ' + WAIVER_URL +
    '\n\nRecuerda: llega 30 minutos antes del inicio de tu test. El test dura entre 1 h y 1 h 30 min. El casco es obligatorio y sin el no podras participar. Lleva tu DNI/NIE/pasaporte.' +
    '\n\nSi no puedes venir, cancela tu reserva con este enlace para liberar la bicicleta a otra persona:\n' + manageLink_(ref, token) +
    '\n\nNos vemos en la ruta,\n' + SENDER_NAME;
  MailApp.sendEmail({ to: email, subject: 'Reserva confirmada · SCOTT Experience 2027 · ' + ref, body: body, htmlBody: confirmationHtml_(nombre, ref, token, items), name: SENDER_NAME, replyTo: ORGANIZER_EMAIL });
}

// Direcciones que reciben copia: el organizador y el coordinador de cada tienda implicada (sin repetir)
function teamRecipients_(items) {
  var out = [], seen = {};
  function add(e) { e = String(e || '').trim(); if (e && e.indexOf('CAMBIAR') === -1 && !seen[e.toLowerCase()]) { seen[e.toLowerCase()] = true; out.push(e); } }
  add(ORGANIZER_EMAIL);
  if (NOTIFY_COORDINATORS) for (var i = 0; i < items.length; i++) add(STORE_COORDINATORS[items[i].store]);
  return out;
}

// Avisos al organizador y a los coordinadores de tienda. Solo si queda cuota diaria de sobra: la confirmacion al participante tiene prioridad.
// El coordinador recibe datos de contacto y de ajuste de la bici; no el DNI ni la fecha de nacimiento.
function notifyTeam_(subject, orgText, coordText, items, orgHtml, coordHtml) {
  var to = teamRecipients_(items);
  for (var i = 0; i < to.length; i++) {
    try {
      if (MailApp.getRemainingDailyQuota() < 5) return;
      var isOrg = String(to[i]).toLowerCase() === String(ORGANIZER_EMAIL).toLowerCase();
      MailApp.sendEmail({ to: to[i], subject: subject, body: isOrg ? orgText : coordText, htmlBody: isOrg ? orgHtml : coordHtml, name: SENDER_NAME, replyTo: ORGANIZER_EMAIL });
    } catch (x) { /* el aviso es secundario */ }
  }
}

// Datos del participante para el coordinador de la tienda (control de reservas y preparacion de bicis)
function coordPersonText_(r) {
  var s = r[COL_SILLIN] !== '' && r[COL_SILLIN] != null ? ' · sillin ' + r[COL_SILLIN] + ' cm' : '';
  return 'Participante: ' + r[9] + ' ' + r[10] + '\nTelefono: ' + r[13] + '\nEmail: ' + r[COL_EMAIL] + '\nPeso: ' + r[COL_PESO] + ' kg' + s;
}

// Una reserva es de PRUEBA (no real) si el nombre o apellidos contienen "prueba" o "test", o si el email es el del organizador.
// Los avisos al equipo (organizador y coordinadores) la marcan de forma muy visible para que nadie prepare bicis por una reserva ficticia.
function isTestBooking_(row) {
  var n = String(row[9] || '') + ' ' + String(row[10] || '');
  if (/\b(prueba|test)\b/i.test(n)) return true;
  return String(row[COL_EMAIL] || '').toLowerCase() === String(ORGANIZER_EMAIL).toLowerCase();
}

// Aviso de reserva nueva o cancelada al organizador y a los coordinadores de las tiendas implicadas
function teamNotice_(kind, ref, row, items) {
  var who = row[9] + ' ' + row[10];
  var head = kind === 'CANCELADA' ? 'Reserva CANCELADA (ref. ' + ref + '). Las bicis quedan libres.' : 'Nueva reserva CONFIRMADA (ref. ' + ref + ')';
  var subject = (kind === 'CANCELADA' ? 'Reserva CANCELADA ' : 'Nueva reserva ') + ref + ' · ' + who + ' · ' + items[0].store;
  var isTest = isTestBooking_(row);
  if (isTest) {
    subject = '[PRUEBA - NO ES UNA RESERVA REAL] ' + subject;
    head = '*** PRUEBA - NO ES UNA RESERVA REAL. IGNORAR: no hay que preparar ninguna bici. Se borrara. ***\n\n' + head;
  }
  notifyTeam_(subject, head + '\n\n' + linesOf_(items) + '\n\n' + personText_(row), head + '\n\n' + linesOf_(items) + '\n\n' + coordPersonText_(row), items,
    teamHtml_(kind, ref, row, items, true, isTest), teamHtml_(kind, ref, row, items, false, isTest));
}

function personText_(r) {
  var s = r[COL_SILLIN] !== '' && r[COL_SILLIN] != null ? '\nAltura de sillin: ' + r[COL_SILLIN] + ' cm' : '';
  return String(r[9]) + ' ' + String(r[10]) + '\nTel: ' + r[13] + '\nEmail: ' + r[COL_EMAIL] + '\nPeso: ' + r[COL_PESO] + ' kg' + s + '\nEmergencia: ' + r[15] + ' ' + r[16];
}

// GET
//   ?action=availability                 -> { ok, booked: { "sesion|bici|talla": n } }
//   ?action=status&ref=...&t=...         -> estado y detalle de una reserva (requiere el token del email)
function blockedList_() {
  var out = [];
  for (var d in BLOCKED_DATES) if (BLOCKED_DATES[d]) out.push(d);
  return out;
}

// Dos tests se solapan si uno empieza antes de que acabe el otro (horas "HH:MM" con cero a la izquierda, comparables como texto)
function overlap_(startA, endA, startB, endB) { return startA < endB && startB < endA; }

function doGet(e) {
  var p = (e && e.parameter) || {};
  var action = p.action || 'availability';
  if (action === 'availability') {
    return json_({ ok: true, booked: countBooked_(allRows_(getSheet_()), new Date().getTime(), ''), blocked: blockedList_() });
  }
  if (action === 'status') {
    var rows = allRows_(getSheet_());
    var mine = rowsOfRef_(rows, String(p.ref || ''));
    var t = String(p.t || '');
    if (!mine.length || !t || String(mine[0].r[COL_TOKEN]) !== t) return json_({ ok: false, error: 'NOT_FOUND' });
    var nowMs = new Date().getTime();
    var r0 = mine[0].r;
    return json_({ ok: true, ref: String(p.ref), state: refState_(mine, nowMs), name: String(r0[9]) + ' ' + String(r0[10]).charAt(0) + '.',
      expiresAt: expMs_(r0), items: itemsOf_(mine) });
  }
  return json_({ ok: false, error: 'BAD_ACTION' });
}

function isAdult_(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return false;
  var now = new Date();
  var age = now.getFullYear() - d.getFullYear();
  var m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age >= 18 && age < 100;
}

function clean_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 120); }

// Evita inyeccion de formulas en la hoja
function safe_(v) { var s = String(v); return /^[=+\-@]/.test(s) ? "'" + s : s; }

// POST (text/plain con JSON): create (por defecto) | confirm | cancel | resend
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var body = JSON.parse(e.postData.contents);
    var action = String(body.action || 'create');
    if (action === 'create') return create_(body);
    if (action === 'confirm') return confirm_(body);
    if (action === 'cancel') return cancel_(body);
    if (action === 'resend') return resend_(body);
    return json_({ ok: false, error: 'BAD_ACTION' });
  } catch (err) {
    return json_({ ok: false, error: 'SERVER', detail: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function create_(body) {
  var p = body.person || {};
  var w = body.waiver || {};
  var bookings = body.bookings || [];
  var nowMs = new Date().getTime();
  var requestId = /^[A-Z0-9]{6,12}$/.test(String(body.requestId || '')) ? String(body.requestId) : '';
  var sh = getSheet_();
  var rows = allRows_(sh);

  // Reintento de una reserva ya guardada (p. ej. se perdio la respuesta): devolver la misma referencia sin duplicar
  if (requestId) {
    for (var q = 0; q < rows.length; q++) {
      var rr = String(rows[q].r[COL_REF]);
      if (rr.length > requestId.length && rr.slice(-(requestId.length + 1)) === '-' + requestId) {
        var same = rowsOfRef_(rows, rr);
        var stt = refState_(same, nowMs);
        if (stt === 'PENDIENTE' || stt === 'CONFIRMADA') return json_({ ok: true, ref: rr, retry: true, pending: stt === 'PENDIENTE', expiresAt: expMs_(same[0].r) });
        return json_({ ok: false, error: 'EXPIRED', detail: 'Tu reserva anterior caduco o se cancelo. Empieza de nuevo.' });
      }
    }
  }

  // --- Anti-abuso basico ---
  if (String(body.hp || '') !== '') return json_({ ok: false, error: 'INVALID', detail: 'Solicitud no valida.' });
  if (typeof body.elapsedMs !== 'number' || body.elapsedMs < MIN_FILL_SECONDS * 1000) return json_({ ok: false, error: 'TOO_FAST', detail: 'Has tardado demasiado poco en rellenar el formulario. Revisa los datos e intentalo de nuevo.' });
  var cache = CacheService.getScriptCache();
  var holdKey = 'holds_' + Math.floor(nowMs / 600000);
  if (Number(cache.get(holdKey) || 0) >= MAX_NEW_HOLDS_PER_10MIN) return json_({ ok: false, error: 'BUSY', detail: 'Hay mucha demanda ahora mismo. Vuelve a intentarlo en unos minutos.' });

  // --- Validacion ---
  if (!bookings.length || bookings.length > 2) return json_({ ok: false, error: 'INVALID', detail: 'Reserva vacia o con demasiados tests.' });
  var required = ['nombre', 'apellidos', 'documento', 'nacimiento', 'telefono', 'email', 'emergenciaNombre', 'emergenciaTelefono'];
  for (var i = 0; i < required.length; i++) {
    if (!clean_(p[required[i]])) return json_({ ok: false, error: 'INVALID', detail: 'Falta el campo ' + required[i] });
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean_(p.email))) return json_({ ok: false, error: 'INVALID', detail: 'Email no valido.' });
  if (!isAdult_(clean_(p.nacimiento))) return json_({ ok: false, error: 'UNDERAGE', detail: 'Solo mayores de 18 anos.' });
  // Descargo: basta con marcar las casillas de lectura y de aceptacion (ya no se pide firmar con el nombre)
  if (w.accepted !== true || w.read !== true || w.version !== WAIVER_VERSION) return json_({ ok: false, error: 'WAIVER', detail: 'Debes marcar que has leido el descargo de responsabilidad y que lo aceptas.' });
  if (body.privacy !== true) return json_({ ok: false, error: 'INVALID', detail: 'Debes aceptar el tratamiento de datos.' });
  // Peso obligatorio (kg); altura de sillin opcional (cm)
  var peso = Math.round(Number(String(p.peso == null ? '' : p.peso).replace(',', '.')) * 10) / 10;
  if (!isFinite(peso) || peso < 30 || peso > 250) return json_({ ok: false, error: 'INVALID', detail: 'Indica tu peso en kg (entre 30 y 250).' });
  var sillinRaw = String(p.sillin == null ? '' : p.sillin).replace(',', '.').replace(/^\s+|\s+$/g, '');
  var sillin = '';
  if (sillinRaw !== '') {
    var sv = Math.round(Number(sillinRaw) * 10) / 10;
    if (!isFinite(sv) || sv < 50 || sv > 100) return json_({ ok: false, error: 'INVALID', detail: 'La altura de sillin debe estar entre 50 y 100 cm (o dejala en blanco).' });
    sillin = sv;
  }

  var booked = countBooked_(rows, nowMs, '');
  var email = clean_(p.email).toLowerCase();

  // Un mismo documento no puede repetir sesion; mismo dia: maximo un test de cada tipo (el email puede compartirse)
  var docK = docKey_(clean_(p.documento, 30));
  var existing = {};
  var slotsOf = {};
  var pendingRefs = {}, pendingCount = 0, activeRefs = {}, activeCount = 0;
  for (var k = 0; k < rows.length; k++) {
    var r = rows[k].r;
    if (!rowActive_(r, nowMs)) continue;
    var dk = docKey_(r[COL_DOC]);
    existing[dk + '|' + sid_(r[2], r[4], r[6], r[3])] = true;
    existing[dk + '|day|' + txt_(r[2]) + '|' + r[6]] = true;   // mismo dia y tipo
    (slotsOf[dk] = slotsOf[dk] || []).push({ date: txt_(r[2]), start: String(r[3]).slice(0, 5), end: String(r[3]).slice(6, 11) });   // horario ocupado
    if (String(r[COL_EMAIL]).toLowerCase() === email) {
      if (!activeRefs[r[COL_REF]]) { activeRefs[r[COL_REF]] = true; activeCount++; }
      if (String(r[COL_ESTADO]) === 'PENDIENTE' && !pendingRefs[r[COL_REF]]) { pendingRefs[r[COL_REF]] = true; pendingCount++; }
    }
  }
  if (pendingCount >= MAX_PENDING_PER_EMAIL) return json_({ ok: false, error: 'TOO_MANY', detail: 'Ya tienes reservas pendientes de confirmar con este email. Revisa tu correo o espera unos minutos a que caduquen.' });
  if (activeCount >= MAX_ACTIVE_PER_EMAIL) return json_({ ok: false, error: 'TOO_MANY', detail: 'Este email ya tiene el maximo de reservas activas. Si necesitas mas, contacta con la organizacion.' });

  var seen = {};
  for (var j = 0; j < bookings.length; j++) {
    var b = bookings[j];
    var s = SESSIONS[b.sessionId];
    var bike = BIKES[b.bikeId];
    if (!s || !bike || bike.type !== s.type) return json_({ ok: false, error: 'INVALID', detail: 'Sesion o bicicleta no valida.' });
    if (BLOCKED_DATES[s.date]) return json_({ ok: false, error: 'BLOCKED', detail: 'Las reservas de ese dia abriran proximamente.' });
    if (!STOCK[b.bikeId] || !(b.size in STOCK[b.bikeId])) return json_({ ok: false, error: 'INVALID', detail: 'Talla no valida.' });
    if (seen[b.sessionId]) return json_({ ok: false, error: 'INVALID', detail: 'Sesion repetida.' });
    seen[b.sessionId] = true;
    var dayType = s.date + '|' + s.type;
    if (seen[dayType]) return json_({ ok: false, error: 'INVALID', detail: 'Solo un test de cada tipo por dia.' });
    seen[dayType] = true;
    // No se puede reservar dos tests que se solapan en el tiempo (p. ej. MTB y gravel a la misma hora): no se puede estar en los dos
    for (var o = 0; o < j; o++) {
      var so = SESSIONS[bookings[o].sessionId];
      if (so && so.date === s.date && overlap_(s.start, s.end, so.start, so.end)) return json_({ ok: false, error: 'INVALID', detail: 'Has elegido dos tests a la misma hora. Elige solo uno en cada turno.' });
    }
    var mySlots = slotsOf[docK] || [];
    for (var m = 0; m < mySlots.length; m++) {
      if (mySlots[m].date === s.date && overlap_(s.start, s.end, mySlots[m].start, mySlots[m].end)) return json_({ ok: false, error: 'DUPLICATE', detail: 'Ya tienes otro test reservado a esa hora con este documento.' });
    }
    if (existing[docK + '|day|' + s.date + '|' + s.type]) return json_({ ok: false, error: 'DUPLICATE', detail: 'Ya existe una reserva (confirmada o pendiente de confirmar) de este tipo de test ese dia con este documento.' });
    if (existing[docK + '|' + b.sessionId]) return json_({ ok: false, error: 'DUPLICATE', detail: 'Ya existe una reserva (confirmada o pendiente de confirmar) para este test con este documento.' });
    var key = b.sessionId + '|' + b.bikeId + '|' + b.size;
    if ((booked[key] || 0) >= STOCK[b.bikeId][b.size]) {
      return json_({ ok: false, error: 'SOLD_OUT', detail: 'Esa bicicleta/talla se acaba de agotar para este test.', key: key });
    }
  }

  // Solo en modo "validar por email" es imprescindible poder enviar el correo; en modo directo la reserva se guarda igualmente
  if (REQUIRE_EMAIL_CONFIRMATION && MailApp.getRemainingDailyQuota() < 1) return json_({ ok: false, error: 'MAIL', detail: 'Ahora mismo no podemos enviar el email de confirmacion. Intentalo mas tarde.' });

  // --- Guardar: CONFIRMADA (modo directo) o PENDIENTE reteniendo el stock HOLD_MINUTES minutos ---
  var estado = REQUIRE_EMAIL_CONFIRMATION ? 'PENDIENTE' : 'CONFIRMADA';
  var ref = 'SCX-' + Utilities.formatDate(new Date(), 'Europe/Madrid', 'MMdd') + '-' + (requestId || Math.random().toString(36).slice(2, 8).toUpperCase());
  var token = Utilities.getUuid().replace(/-/g, '');
  var expMs = nowMs + HOLD_MINUTES * 60000;
  var now = nowText_();
  var acceptedAt = clean_(w.acceptedAt, 40) || now;
  var firstRow = sh.getLastRow() + 1;
  bookings.forEach(function (bk) {
    var se = SESSIONS[bk.sessionId];
    var bi = BIKES[bk.bikeId];
    sh.getRange(sh.getLastRow() + 1, 1, 1, HEADERS.length).setNumberFormat('@');
    sh.appendRow([now, ref, se.date, se.start + '-' + se.end, se.city, se.store, se.type, bi.label, bk.size,
      safe_(clean_(p.nombre)), safe_(clean_(p.apellidos)), safe_(clean_(p.documento, 30)), clean_(p.nacimiento, 10),
      safe_(clean_(p.telefono, 30)), email, safe_(clean_(p.emergenciaNombre)), safe_(clean_(p.emergenciaTelefono, 30)),
      'SI', WAIVER_VERSION, 'Casillas de lectura y aceptacion (sin firma)', acceptedAt, 'SI', estado, token, REQUIRE_EMAIL_CONFIRMATION ? String(expMs) : '', now,
      peso, sillin]);
  });
  SpreadsheetApp.flush();

  var mine = rowsOfRef_(allRows_(sh), ref);
  var items = itemsOf_(mine);

  if (REQUIRE_EMAIL_CONFIRMATION) {
    // Modo "validar por email": si no se puede enviar el correo, se deshace la reserva
    try {
      sendVerification_(email, clean_(p.nombre), ref, token, expMs, items);
    } catch (mailErr) {
      for (var m = 0; m < mine.length; m++) setState_(sh, mine[m].n, 'EXPIRADA', null);
      return json_({ ok: false, error: 'MAIL', detail: 'No hemos podido enviar el email de confirmacion. Comprueba la direccion o intentalo mas tarde.' });
    }
    cache.put(holdKey, String(Number(cache.get(holdKey) || 0) + 1), 700);
    return json_({ ok: true, ref: ref, pending: true, expiresAt: expMs });
  }

  // Modo directo: reserva CONFIRMADA, UN solo email al participante, y aviso al organizador y a los coordinadores de las tiendas
  var emailSent = true;
  try {
    sendConfirmation_(email, clean_(p.nombre), ref, token, items);
  } catch (mailErr2) {
    emailSent = false;   // la reserva ya esta guardada y confirmada; la web lo indicara
  }
  teamNotice_('NUEVA', ref, mine[0].r, items);
  cache.put(holdKey, String(Number(cache.get(holdKey) || 0) + 1), 700);
  return json_({ ok: true, ref: ref, pending: false, emailSent: emailSent });
}

// Localiza la reserva y valida el token del email
function findByToken_(body) {
  var sh = getSheet_();
  var rows = allRows_(sh);
  var ref = String(body.ref || ''), t = String(body.t || '');
  var mine = rowsOfRef_(rows, ref);
  if (!mine.length || !t || String(mine[0].r[COL_TOKEN]) !== t) return null;
  return { sh: sh, rows: rows, mine: mine, ref: ref };
}

function confirm_(body) {
  var f = findByToken_(body);
  if (!f) return json_({ ok: false, error: 'NOT_FOUND' });
  var nowMs = new Date().getTime();
  var st = refState_(f.mine, nowMs);
  if (st === 'CONFIRMADA') return json_({ ok: true, state: 'CONFIRMADA', ref: f.ref, items: itemsOf_(f.mine) });
  if (st === 'CANCELADA') return json_({ ok: false, error: 'CANCELLED', detail: 'Esta reserva fue cancelada.' });

  // PENDIENTE (o caducada): se puede confirmar si la bici sigue libre
  var booked = countBooked_(f.rows, nowMs, f.ref);
  var docK = docKey_(f.mine[0].r[COL_DOC]);
  for (var i = 0; i < f.mine.length; i++) {
    var r = f.mine[i].r, sid = sid_(r[2], r[4], r[6], r[3]), bikeId = findBikeId_(r[7]);
    var key = sid + '|' + bikeId + '|' + r[8];
    if (STOCK[bikeId] && (booked[key] || 0) >= STOCK[bikeId][r[8]]) return json_({ ok: false, error: 'SOLD_OUT', detail: 'Esa bicicleta ya no esta disponible.' });
  }
  for (var d = 0; d < f.rows.length; d++) {   // que no haya otra reserva activa del mismo documento para lo mismo
    var o = f.rows[d].r;
    if (String(o[COL_REF]) === f.ref || !rowActive_(o, nowMs) || docKey_(o[COL_DOC]) !== docK) continue;
    for (var c = 0; c < f.mine.length; c++) {
      var m = f.mine[c].r;
      if (sid_(o[2], o[4], o[6], o[3]) === sid_(m[2], m[4], m[6], m[3]) || (txt_(o[2]) === txt_(m[2]) && o[6] === m[6])) return json_({ ok: false, error: 'DUPLICATE', detail: 'Ya tienes otra reserva activa para ese test.' });
    }
  }
  for (var n = 0; n < f.mine.length; n++) setState_(f.sh, f.mine[n].n, 'CONFIRMADA', null);
  SpreadsheetApp.flush();
  var items = itemsOf_(f.mine);
  teamNotice_('NUEVA', f.ref, f.mine[0].r, items);
  return json_({ ok: true, state: 'CONFIRMADA', ref: f.ref, items: items });
}

function cancel_(body) {
  var f = findByToken_(body);
  if (!f) return json_({ ok: false, error: 'NOT_FOUND' });
  var nowMs = new Date().getTime();
  var st = refState_(f.mine, nowMs);
  if (st === 'CANCELADA') return json_({ ok: true, state: 'CANCELADA', ref: f.ref });
  for (var i = 0; i < f.mine.length; i++) {
    var cur = String(f.mine[i].r[COL_ESTADO]);
    if (cur === 'CONFIRMADA' || cur === 'PENDIENTE') setState_(f.sh, f.mine[i].n, 'CANCELADA', null);
  }
  SpreadsheetApp.flush();
  if (st === 'CONFIRMADA') {
    teamNotice_('CANCELADA', f.ref, f.mine[0].r, itemsOf_(f.mine));
  }
  return json_({ ok: true, state: 'CANCELADA', ref: f.ref });
}

// Reenviar el email de confirmacion (maximo 2 veces por reserva)
function resend_(body) {
  var ref = String(body.ref || '');
  var sh = getSheet_();
  var rows = allRows_(sh);
  var mine = rowsOfRef_(rows, ref);
  var nowMs = new Date().getTime();
  if (!mine.length || refState_(mine, nowMs) !== 'PENDIENTE') return json_({ ok: false, error: 'NOT_FOUND' });
  var cache = CacheService.getScriptCache();
  var key = 'resend_' + ref;
  var n = Number(cache.get(key) || 0);
  if (n >= 2) return json_({ ok: false, error: 'RATE', detail: 'Ya hemos reenviado el email dos veces. Revisa tambien la carpeta de spam.' });
  if (MailApp.getRemainingDailyQuota() < 1) return json_({ ok: false, error: 'MAIL', detail: 'No podemos enviar emails ahora mismo. Intentalo mas tarde.' });
  var r0 = mine[0].r;
  try {
    sendVerification_(String(r0[COL_EMAIL]), String(r0[9]), ref, String(r0[COL_TOKEN]), expMs_(r0), itemsOf_(mine));
  } catch (x) {
    return json_({ ok: false, error: 'MAIL', detail: 'No hemos podido enviar el email.' });
  }
  cache.put(key, String(n + 1), 1800);
  return json_({ ok: true });
}

/* ================== RECORDATORIO 72 H ==================
 * sendReminders() se ejecuta cada hora con un activador de tiempo (ver DEPLOY.md). Para cada reserva CONFIRMADA
 * cuyo test empieza dentro de REMINDER_HOURS horas y que aun no tiene recordatorio, envia UN email al participante con
 * los datos del test y el enlace para cancelar. Marca la fila en la columna "Recordatorio 72h" para no repetirlo.
 * No cancela nada: si no hay respuesta, la reserva sigue en pie.
 */

// Inicio real del test (hora de Espana) en milisegundos
function sessionStartMs_(date, hhmm) {
  return Utilities.parseDate(txt_(date) + ' ' + hhmm, 'Europe/Madrid', 'yyyy-MM-dd HH:mm').getTime();
}

// "Fecha registro" de la fila en milisegundos (Sheets puede devolverla como texto o como fecha)
function registeredMs_(v) {
  try {
    if (Object.prototype.toString.call(v) === '[object Date]') return v.getTime();
    return Utilities.parseDate(String(v), 'Europe/Madrid', 'yyyy-MM-dd HH:mm:ss').getTime();
  } catch (e) { return 0; }
}

function reminderBody_(nombre, ref, token, items) {
  return 'Hola ' + nombre + ',\n\nTe recordamos tu reserva del SCOTT Experience 2027 (ref. ' + ref + '). Tu test es dentro de unos dias:\n\n' + linesOf_(items) +
    '\n\nLlega 30 minutos antes del inicio. El casco es obligatorio y sin el no podras participar. Lleva tu DNI/NIE/pasaporte.' +
    '\n\nSi no puedes venir, cancela tu reserva con este enlace para liberar la bicicleta a otra persona:\n' + manageLink_(ref, token) +
    '\n\nSi no cancelas no hace falta que respondas: tu reserva sigue en pie y te esperamos.\n\nNos vemos en la ruta,\n' + SENDER_NAME;
}

// Nucleo. opts (solo para pruebas): { windowHours, onlyEmail, nowMs }. Devuelve el numero de recordatorios enviados.
function runReminders_(opts) {
  opts = opts || {};
  var windowMs = (opts.windowHours || REMINDER_HOURS) * 3600000;
  var nowMs = opts.nowMs || new Date().getTime();
  var only = opts.onlyEmail ? String(opts.onlyEmail).toLowerCase() : '';
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);   // evita pisarse con reservas y cancelaciones simultaneas
  try {
    var sh = getSheet_();
    var rows = allRows_(sh);
    var groups = {}, order = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i].r;
      if (String(r[COL_ESTADO]) !== 'CONFIRMADA') continue;            // solo reservas confirmadas (no canceladas ni pendientes)
      if (String(r[COL_REMIND]) !== '') continue;                       // ya tiene recordatorio (o "no aplica")
      if (only && String(r[COL_EMAIL]).toLowerCase() !== only) continue;
      var ses = SESSIONS[sid_(r[2], r[4], r[6], r[3])];
      if (!ses) continue;
      var ref = String(r[COL_REF]);
      if (!groups[ref]) { groups[ref] = { rows: [], startMs: 0 }; order.push(ref); }
      var st = sessionStartMs_(ses.date, ses.start);
      groups[ref].rows.push(rows[i]);
      if (!groups[ref].startMs || st < groups[ref].startMs) groups[ref].startMs = st;
    }
    var sent = 0;
    for (var g = 0; g < order.length; g++) {
      var grp = groups[order[g]];
      var dueMs = grp.startMs - windowMs;                               // momento en que toca recordar
      if (nowMs < dueMs) continue;                                      // aun no toca
      var stamp = Utilities.formatDate(new Date(nowMs), 'Europe/Madrid', 'yyyy-MM-dd HH:mm');
      var r0 = grp.rows[0].r;
      // Reserva hecha dentro de la ventana (o test ya inminente): el email de confirmacion ya hace de recordatorio
      if (registeredMs_(r0[0]) > dueMs || nowMs >= grp.startMs - REMINDER_MIN_LEAD_HOURS * 3600000) {
        for (var a = 0; a < grp.rows.length; a++) sh.getRange(grp.rows[a].n, COL_REMIND + 1).setValue('NO APLICA');
        continue;
      }
      if (sent >= REMINDER_MAX_PER_RUN) break;
      if (MailApp.getRemainingDailyQuota() < 5) break;                  // se reintenta en la siguiente ejecucion
      try {
        MailApp.sendEmail({ to: String(r0[COL_EMAIL]), subject: 'Recordatorio · tu test SCOTT · ' + order[g], name: SENDER_NAME, replyTo: ORGANIZER_EMAIL,
          body: reminderBody_(String(r0[9]), order[g], String(r0[COL_TOKEN]), itemsOf_(grp.rows)),
          htmlBody: reminderHtml_(String(r0[9]), order[g], String(r0[COL_TOKEN]), itemsOf_(grp.rows)) });
      } catch (mailErr) { continue; }                                   // si falla, se reintenta
      for (var b = 0; b < grp.rows.length; b++) sh.getRange(grp.rows[b].n, COL_REMIND + 1).setValue('ENVIADO ' + stamp);
      sent++;
    }
    SpreadsheetApp.flush();
    return sent;
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

// Funcion que ejecuta el activador horario
function sendReminders() {
  var n = runReminders_({});
  Logger.log('Recordatorios enviados: ' + n);
}

// Prueba manual (ejecutar desde el editor, solo en la copia desplegada): crea una reserva ficticia a nombre de ORGANIZER_EMAIL,
// comprueba que se envia el recordatorio solo a esa direccion (sin avisar a coordinadores) y borra la fila de prueba.
function pruebaRecordatorio() {
  var sh = getSheet_();
  var ref = 'SCX-TEST-' + Utilities.formatDate(new Date(), 'Europe/Madrid', 'HHmmss');
  var bikeId = 'mtb-team-issue-carbon-black';
  var row = ['2026-08-01 10:00:00', ref, '2026-12-14', '09:30-11:00', 'Córdoba', 'Córdoba Bike', 'mtb', BIKES[bikeId].label, 'M',
    'Prueba', 'Recordatorio', 'TEST000', '1990-01-01', '600000000', ORGANIZER_EMAIL, 'Contacto', '611000000', 'SI', WAIVER_VERSION,
    'prueba', '2026-08-01T10:00:00Z', 'SI', 'CONFIRMADA', 'tokenprueba0000000000000000000000', '', '2026-08-01 10:00:00', 74, '', ''];
  sh.appendRow(row);
  SpreadsheetApp.flush();
  try {
    var n = runReminders_({ windowHours: 24 * 90, onlyEmail: ORGANIZER_EMAIL });
    var again = runReminders_({ windowHours: 24 * 90, onlyEmail: ORGANIZER_EMAIL });
    Logger.log('Primera ejecucion: ' + n + ' enviado(s). Segunda ejecucion (no debe repetir): ' + again + '.');
  } finally {
    var all = allRows_(sh);
    for (var i = all.length - 1; i >= 0; i--) if (String(all[i].r[COL_REF]) === ref) sh.deleteRow(all[i].n);
    Logger.log('Fila de prueba ' + ref + ' eliminada.');
  }
}

// =====================================================================================================================
// CORREOS CON LA IMAGEN DE LA LANDING (HTML)
// Mismo estilo que la web: cabecera oscura con el logo SCOTT, tipografia Helvetica/Arial en negrita, botones oscuros y
// tarjetas con la bici, la talla, el horario y la tienda. Todos los correos llevan ademas la version en texto plano
// (body) por si el cliente de correo no muestra HTML. Las imagenes se sirven desde la propia web (GitHub Pages).
// Codigo ES5 (motor antiguo de Apps Script): sin flechas, plantillas de texto, let/const.
// =====================================================================================================================
var MAIL_FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";
var MAIL_INK = '#020817', MAIL_INK2 = '#333a48', MAIL_MUTED = '#566074', MAIL_LINE = '#e4e6ea', MAIL_SOFT = '#f3f4f5';
var DOW_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
var MON_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function esc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// Direccion publica de un archivo de la web (por ejemplo assets/img/email/scott-logo-white.png)
function assetUrl_(path) { return String(MANAGE_URL).replace(/reserva\.html.*$/, '') + path; }
function dateEs_(iso) {
  var p = String(iso).split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
  return DOW_ES[d.getUTCDay()] + ' ' + (+p[2]) + ' de ' + MON_ES[+p[1] - 1];
}
function minutesBetween_(a, b) {
  var pa = String(a).split(':'), pb = String(b).split(':');
  return (+pb[0] * 60 + +pb[1]) - (+pa[0] * 60 + +pa[1]);
}
function arriveText_(it) {
  var m = it.arrive ? minutesBetween_(it.arrive, it.start) : 0;
  return 'A las ' + esc_(it.arrive || it.start) + (m > 0 ? ' (' + m + ' minutos antes del inicio)' : '');
}

function mailBtn_(href, label) {
  return '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:14px 0 0 0;"><tr><td bgcolor="' + MAIL_INK + '" style="background:' + MAIL_INK + ';border-radius:3px;">' +
    '<a href="' + esc_(href) + '" style="display:inline-block;padding:14px 26px;font:700 14px ' + MAIL_FONT + ';letter-spacing:.05em;text-transform:uppercase;color:#ffffff;text-decoration:none;">' + esc_(label) + '</a></td></tr></table>';
}
function mailRow_(label, valueHtml) {
  return '<tr><td valign="top" width="84" style="padding:8px 8px 4px 0;font:700 10px ' + MAIL_FONT + ';letter-spacing:.12em;text-transform:uppercase;color:' + MAIL_MUTED + ';">' + esc_(label) + '</td>' +
    '<td valign="top" style="padding:4px 0;font:400 14px/1.45 ' + MAIL_FONT + ';color:' + MAIL_INK + ';">' + valueHtml + '</td></tr>';
}
function mailChip_(text, bg, fg) {
  return '<span style="display:inline-block;background:' + bg + ';color:' + fg + ';font:700 11px ' + MAIL_FONT + ';letter-spacing:.12em;text-transform:uppercase;padding:6px 11px;border-radius:3px;">' + esc_(text) + '</span>';
}

// Tarjeta de un test: bici + talla, cuando, a que hora presentarse y donde (con el logo de la tienda y enlace a Maps)
function mailItemCard_(it) {
  var bikeId = findBikeId_(it.bike);
  var b = BIKES[bikeId] || {};
  var parts = String(it.bike).split(' · ');
  var bikeName = parts[0], bikeColor = parts.length > 1 ? parts.slice(1).join(' · ') : '';
  var img = b.img ? assetUrl_('assets/img/email/bikes/' + b.img) : '';
  var logo = STORE_LOGOS[it.store];
  var typeTxt = it.type === 'mtb' ? 'MTB' : 'Gravel';
  var h = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ' + MAIL_LINE + ';border-radius:10px;border-collapse:separate;margin:0 0 14px 0;"><tr>';
  if (img) {
    h += '<td width="132" valign="middle" style="width:132px;background:#ffffff;border-radius:9px 0 0 0;padding:8px;"><img src="' + esc_(img) + '" width="116" height="116" alt="' + esc_(bikeName) + '" style="display:block;border:0;width:116px;height:116px;"></td>';
  }
  h += '<td valign="middle" style="padding:16px 18px;">' +
    '<span style="display:inline-block;background:' + MAIL_INK + ';color:#ffffff;font:700 10px ' + MAIL_FONT + ';letter-spacing:.14em;text-transform:uppercase;padding:4px 8px;border-radius:2px;">' + typeTxt + '</span>' +
    '<div style="font:800 18px/1.2 ' + MAIL_FONT + ';color:' + MAIL_INK + ';margin:9px 0 0 0;">' + esc_(bikeName) + '</div>' +
    (bikeColor ? '<div style="font:400 13px/1.4 ' + MAIL_FONT + ';color:' + MAIL_MUTED + ';margin:2px 0 0 0;">' + esc_(bikeColor) + '</div>' : '') +
    '<div style="font:700 13px ' + MAIL_FONT + ';color:' + MAIL_INK + ';margin:8px 0 0 0;">Talla ' + esc_(it.size) + '</div></td></tr>';
  // Donde: logo de la tienda junto al nombre y el enlace a Maps
  var where = '<table role="presentation" cellpadding="0" cellspacing="0"><tr>';
  if (logo) {
    where += '<td valign="top" style="padding-right:10px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="' + esc_(logo.bg) + '" style="background:' + esc_(logo.bg) + ';border:1px solid ' + MAIL_LINE + ';border-radius:6px;padding:4px;">' +
      '<img src="' + esc_(assetUrl_(logo.img)) + '" width="40" alt="' + esc_(it.store) + '" style="display:block;border:0;width:40px;height:auto;"></td></tr></table></td>';
  }
  where += '<td valign="top" style="font:400 14px/1.45 ' + MAIL_FONT + ';color:' + MAIL_INK + ';"><strong>' + esc_(it.store) + '</strong><br>' + esc_(it.city) +
    (it.map ? ' · <a href="' + esc_(it.map) + '" style="color:' + MAIL_INK + ';font-weight:700;">Cómo llegar &rarr;</a>' : '') + '</td></tr></table>';
  h += '<tr><td colspan="2" style="border-top:1px solid ' + MAIL_LINE + ';padding:10px 16px 12px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">' +
    mailRow_('Cuándo', '<strong>' + esc_(dateEs_(it.date)) + '</strong><br>' + esc_(it.start) + '–' + esc_(it.end)) +
    mailRow_('Llegada', arriveText_(it)) +
    mailRow_('Dónde', where) +
    '</table></td></tr></table>';
  return h;
}
function mailItemCards_(items) {
  var h = '';
  for (var i = 0; i < items.length; i++) h += mailItemCard_(items[i]);
  return h;
}

// Marco comun: cabecera con logo, (aviso opcional), chip + titular, cuerpo y pie
//   o: {pre, eyebrow, chipText, chipBg, chipFg, titleHtml, titleText, intro, banner, body, foot}
function mailShell_(o) {
  var h = '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>' + esc_(o.titleText || SENDER_NAME) + '</title></head>' +
    '<body style="margin:0;padding:0;background:' + MAIL_SOFT + ';">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:' + MAIL_SOFT + ';">' + esc_(o.pre || '') + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + MAIL_SOFT + ';"><tr><td align="center" style="padding:24px 12px;">' +
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:12px;border-collapse:separate;">' +
    '<tr><td style="background:' + MAIL_INK + ';border-radius:12px 12px 0 0;padding:22px 22px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>' +
    '<td valign="middle"><img src="' + esc_(assetUrl_('assets/img/email/scott-logo-white.png')) + '" width="120" height="25" alt="SCOTT" style="display:block;border:0;width:120px;height:25px;"></td>' +
    '<td align="right" valign="middle" style="font:700 11px ' + MAIL_FONT + ';letter-spacing:.16em;text-transform:uppercase;color:#aab1c0;">' + esc_(o.eyebrow || SENDER_NAME) + '</td></tr></table></td></tr>';
  if (o.banner) h += '<tr><td style="background:#ffe14d;padding:13px 22px;font:700 13px/1.45 ' + MAIL_FONT + ';color:#231c00;">' + o.banner + '</td></tr>';
  h += '<tr><td style="padding:28px 22px 4px 22px;">' + mailChip_(o.chipText, o.chipBg, o.chipFg) +
    '<div style="font:800 28px/1.1 ' + MAIL_FONT + ';letter-spacing:-.01em;text-transform:uppercase;color:' + MAIL_INK + ';margin:14px 0 0 0;">' + o.titleHtml + '</div>' +
    (o.intro ? '<div style="font:400 15px/1.55 ' + MAIL_FONT + ';color:' + MAIL_INK2 + ';margin:12px 0 0 0;">' + o.intro + '</div>' : '') + '</td></tr>' +
    '<tr><td style="padding:20px 22px 8px 22px;">' + o.body + '</td></tr>' +
    '<tr><td style="background:#ffffff;border-top:1px solid ' + MAIL_LINE + ';border-radius:0 0 12px 12px;padding:22px 22px 26px 22px;font:400 12px/1.6 ' + MAIL_FONT + ';color:' + MAIL_MUTED + ';">' + o.foot + '</td></tr>' +
    '</table></td></tr></table></body></html>';
  return h;
}

// Recuadro "Antes de venir" (casco, documento, duracion, descargo)
function mailInfoBox_(withWaiver) {
  var li = function (t) { return '<tr><td valign="top" width="18" style="padding:3px 0;font:700 14px ' + MAIL_FONT + ';color:' + MAIL_INK + ';">&bull;</td><td style="padding:3px 0;font:400 14px/1.5 ' + MAIL_FONT + ';color:' + MAIL_INK2 + ';">' + t + '</td></tr>'; };
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + MAIL_SOFT + ';border-radius:10px;margin:6px 0 0 0;"><tr><td style="padding:18px 20px;">' +
    '<div style="font:800 13px ' + MAIL_FONT + ';letter-spacing:.12em;text-transform:uppercase;color:' + MAIL_INK + ';margin:0 0 6px 0;">Antes de venir</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' +
    li('<strong>Casco obligatorio.</strong> Sin casco no se puede participar.') +
    li('<strong>Lleva tu documento</strong> de identidad (DNI/NIE/pasaporte).') +
    li('<strong>Duración:</strong> entre 1 h y 1 h 30 min de ruta al aire libre.') +
    (withWaiver ? li('Descargo de responsabilidad aceptado (' + esc_(WAIVER_VERSION) + '): <a href="' + esc_(WAIVER_URL) + '" style="color:' + MAIL_INK + ';font-weight:700;">ver documento</a>.') : '') +
    '</table></td></tr></table>';
}
function mailSign_(extra) {
  return (extra ? extra + '<br><br>' : '') + '<strong style="color:' + MAIL_INK + ';">' + esc_(SENDER_NAME) + '</strong><br>Responde a este correo si tienes cualquier duda.';
}
function firstName_(nombre) { return String(nombre).split(' ')[0]; }

// --- Participante: reserva confirmada
function confirmationHtml_(nombre, ref, token, items) {
  return mailShell_({
    pre: 'Tu reserva está confirmada · ' + dateEs_(items[0].date) + ' · ' + items[0].store,
    eyebrow: SENDER_NAME, chipText: 'Reserva confirmada', chipBg: '#e6f4ec', chipFg: '#0b7a3b',
    titleHtml: '¡Te esperamos, ' + esc_(firstName_(nombre)) + '!', titleText: 'Reserva confirmada · ' + SENDER_NAME,
    intro: 'Tu reserva para el <strong>' + esc_(SENDER_NAME) + '</strong> está confirmada. Referencia: <strong>' + esc_(ref) + '</strong>.',
    body: mailItemCards_(items) + mailInfoBox_(true) +
      '<div style="font:400 14px/1.55 ' + MAIL_FONT + ';color:' + MAIL_INK2 + ';margin:22px 0 0 0;">Si no puedes venir, cancela tu reserva para liberar la bicicleta a otra persona.</div>' +
      mailBtn_(manageLink_(ref, token), 'Cancelar mi reserva'),
    foot: mailSign_('Nos vemos en la ruta.')
  });
}
// --- Participante: falta confirmar (solo si REQUIRE_EMAIL_CONFIRMATION = true)
function verificationHtml_(nombre, ref, token, until, items) {
  return mailShell_({
    pre: 'Un último paso: confirma tu reserva antes de las ' + until,
    eyebrow: SENDER_NAME, chipText: 'Falta un paso', chipBg: '#fff4cc', chipFg: '#7a5b00',
    titleHtml: 'Confirma tu reserva', titleText: 'Confirma tu reserva · ' + SENDER_NAME,
    intro: 'Hola ' + esc_(firstName_(nombre)) + ', un último paso: confirma tu reserva del <strong>' + esc_(SENDER_NAME) + '</strong> (ref. <strong>' + esc_(ref) + '</strong>). Tienes hasta las <strong>' + esc_(until) + '</strong> (hora de España).',
    body: mailItemCards_(items) + mailBtn_(manageLink_(ref, token), 'Confirmar mi reserva') +
      '<div style="font:400 13px/1.55 ' + MAIL_FONT + ';color:' + MAIL_MUTED + ';margin:14px 0 20px 0;">Si no confirmas a tiempo, la bicicleta se libera automáticamente para otras personas. Si no has hecho tú esta reserva, ignora este mensaje: no se confirmará.</div>' + mailInfoBox_(true),
    foot: mailSign_('Para cancelar más adelante, usa este mismo enlace.')
  });
}
// --- Participante: recordatorio
function reminderHtml_(nombre, ref, token, items) {
  return mailShell_({
    pre: 'Tu test es dentro de unos días · ' + dateEs_(items[0].date) + ' · ' + items[0].store,
    eyebrow: SENDER_NAME, chipText: 'Recordatorio', chipBg: MAIL_INK, chipFg: '#ffffff',
    titleHtml: 'Tu test es dentro de unos días', titleText: 'Recordatorio · ' + SENDER_NAME,
    intro: 'Hola ' + esc_(firstName_(nombre)) + ', te recordamos tu reserva del <strong>' + esc_(SENDER_NAME) + '</strong> (ref. <strong>' + esc_(ref) + '</strong>).',
    body: mailItemCards_(items) + mailInfoBox_(false) +
      '<div style="font:400 14px/1.55 ' + MAIL_FONT + ';color:' + MAIL_INK2 + ';margin:22px 0 0 0;">Si no puedes venir, cancela tu reserva para liberar la bicicleta a otra persona. Si no cancelas no hace falta que respondas: tu reserva sigue en pie y te esperamos.</div>' +
      mailBtn_(manageLink_(ref, token), 'Cancelar mi reserva'),
    foot: mailSign_('Nos vemos en la ruta.')
  });
}
// --- Equipo (organizador y responsables de tienda): reserva nueva o cancelada
//     isOrg = true: incluye el contacto de emergencia. Los responsables no ven DNI, nacimiento ni contacto de emergencia.
function teamHtml_(kind, ref, row, items, isOrg, isTest) {
  var cancel = kind === 'CANCELADA';
  var who = String(row[9]) + ' ' + String(row[10]);
  var sillin = (row[COL_SILLIN] !== '' && row[COL_SILLIN] != null) ? esc_(row[COL_SILLIN]) + ' cm' : '';
  var tel = esc_(String(row[13]).replace(/^'/, '')), mail = esc_(String(row[COL_EMAIL]).replace(/^'/, ''));
  var telHref = esc_(String(row[13]).replace(/[^0-9+]/g, ''));
  var person = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + MAIL_SOFT + ';border-radius:10px;margin:6px 0 0 0;"><tr><td style="padding:16px 20px;">' +
    '<div style="font:800 13px ' + MAIL_FONT + ';letter-spacing:.12em;text-transform:uppercase;color:' + MAIL_INK + ';margin:0 0 6px 0;">Participante</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0">' +
    mailRow_('Nombre', '<strong>' + esc_(who) + '</strong>') +
    mailRow_('Teléfono', '<a href="tel:' + telHref + '" style="color:' + MAIL_INK + ';">' + tel + '</a>') +
    mailRow_('Email', '<a href="mailto:' + mail + '" style="color:' + MAIL_INK + ';">' + mail + '</a>') +
    mailRow_('Peso', esc_(row[COL_PESO]) + ' kg') + (sillin ? mailRow_('Altura sillín', sillin) : '') +
    (isOrg ? mailRow_('Emergencia', esc_(row[15]) + ' · ' + esc_(row[16])) : '') + '</table></td></tr></table>';
  var note = cancel ? 'Esta reserva se ha cancelado: las bicis quedan libres y ya no hace falta prepararlas.' :
    (isOrg ? 'Reserva confirmada y guardada en la hoja de reservas.' : 'Prepara la bicicleta y la talla indicadas para esta persona.');
  return mailShell_({
    pre: (cancel ? 'Reserva cancelada · ' : 'Nueva reserva · ') + who + ' · ' + items[0].store,
    eyebrow: 'Aviso interno', chipText: cancel ? 'Reserva cancelada' : 'Nueva reserva', chipBg: cancel ? '#fdecec' : '#e6f4ec', chipFg: cancel ? '#c0262d' : '#0b7a3b',
    titleHtml: esc_(who), titleText: (cancel ? 'Reserva cancelada · ' : 'Nueva reserva · ') + who,
    intro: esc_(note) + ' Referencia: <strong>' + esc_(ref) + '</strong>.',
    banner: isTest ? 'PRUEBA · NO ES UNA RESERVA REAL.<br><span style="font-weight:400;">Ignorar: no hay que preparar ninguna bici. Se borrará.</span>' : '',
    body: mailItemCards_(items) + person,
    foot: 'Aviso automático de <strong style="color:' + MAIL_INK + ';">' + esc_(SENDER_NAME) + '</strong>. ' + (isOrg ? '' : 'Por privacidad no se incluyen el DNI, la fecha de nacimiento ni el contacto de emergencia.')
  });
}

// Vista previa: envia UNA muestra de cada correo SOLO al organizador (ORGANIZER_EMAIL). No crea reservas ni avisa a nadie mas.
// Ejecutar desde el editor de Apps Script para ver como llegan los correos a la bandeja.
function pruebaCorreos() {
  var s = SESSIONS['2026-12-12_malaga_mtb_1000'] || SESSIONS[Object.keys(SESSIONS)[0]];
  var bikeId = Object.keys(BIKES)[0];
  var it = { type: s.type, date: s.date, start: s.start, end: s.end, arrive: s.arrive, store: s.store, city: s.city, map: s.map, bike: BIKES[bikeId].label, size: 'M' };
  var it2 = { type: 'gravel', date: s.date, start: '12:00', end: '13:30', arrive: '11:30', store: s.store, city: s.city, map: s.map, bike: 'Addict Gravel 20 · Watery Black', size: 'L' };
  var items = [it, it2];
  var row = ['', 'SCX-VISTA', s.date, '', s.city, s.store, s.type, it.bike, 'M', 'Nombre', 'Apellidos', 'X', '', '600 000 000', ORGANIZER_EMAIL, 'Contacto', '611 000 000', '', '', '', '', '', '', '', '', '', 74, 72, ''];
  var tag = '[VISTA PREVIA] ';
  function send(subject, html) { MailApp.sendEmail({ to: ORGANIZER_EMAIL, subject: tag + subject, body: 'Vista previa de correo (ver en HTML).', htmlBody: html, name: SENDER_NAME, replyTo: ORGANIZER_EMAIL }); }
  send('Reserva confirmada (participante)', confirmationHtml_('Nombre', 'SCX-VISTA', 'tokenvista', items));
  send('Recordatorio (participante)', reminderHtml_('Nombre', 'SCX-VISTA', 'tokenvista', items));
  send('Confirma tu reserva (participante, modo antiguo)', verificationHtml_('Nombre', 'SCX-VISTA', 'tokenvista', '12:30', [it]));
  send('Nueva reserva (organizador)', teamHtml_('NUEVA', 'SCX-VISTA', row, items, true, true));
  send('Nueva reserva (responsable de tienda)', teamHtml_('NUEVA', 'SCX-VISTA', row, items, false, true));
  send('Reserva cancelada (equipo)', teamHtml_('CANCELADA', 'SCX-VISTA', row, [it], false, true));
  Logger.log('Enviadas 6 vistas previas a ' + ORGANIZER_EMAIL);
}
