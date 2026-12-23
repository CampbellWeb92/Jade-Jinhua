let publicDuration=60;
// Jade Jinhua Schedule - Full live booking manager
// Shared Supabase system for public availability, bookings, buffers, custom hours,
// public notices, holiday overrides, settings, history and Realtime sync.
let db = null;
let schedule = {};
let dailyLocations = {};
let publicBlocks = {};
let holidayOverrides = {};
let settings = { defaultBufferMinutes: 15, minNoticeMinutes: 120, maxAdvanceDays: 60 };
let appointments = [];
let historyRows = [];
let viewDate = startOfMonth(new Date());
let adminViewDate = startOfMonth(new Date());
let selectedDate = isoDate(new Date());
let adminSelectedDate = selectedDate;
let adminDraft = null;
let realtimeChannels = [];
let adminRealtimeSubscribed = false;
let deferredInstallPrompt = null;
// Pending booking alert preferences are stored per device/browser.
let bookingAlertsEnabled = localStorage.getItem('jade_booking_alerts_enabled') === 'true';
let bookingAlertSoundEnabled = localStorage.getItem('jade_booking_alert_sound') !== 'false';
let bookingAlertAudio = null;
let currentAlertAppointmentId = null;
let bookingAlertDismissTimer = null;
let pendingAlertOpenRequested = new URLSearchParams(location.search).get('pending') === '1';
const alertedPendingIds = new Set();
const $ = id => document.getElementById(id);
const qsa = selector => [...document.querySelectorAll(selector)];
function configured() {
  return window.SUPABASE_URL && !window.SUPABASE_URL.includes("PASTE_") &&
    window.SUPABASE_PUBLISHABLE_KEY && !window.SUPABASE_PUBLISHABLE_KEY.includes("PASTE_");
}
function pad(n) { return String(n).padStart(2, "0"); }
function isoDate(date) { return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`; }
function parseISODate(key) { const [y,m,d] = key.split("-").map(Number); return new Date(y,m-1,d); }
function startOfMonth(date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
function sameMonth(a,b) { return a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth(); }
function prettyDate(key) { return parseISODate(key).toLocaleDateString("en-ZA", {weekday:"short", day:"numeric", month:"short", year:"numeric"}); }
function monthText(date) { return date.toLocaleDateString("en-ZA", {month:"long", year:"numeric"}); }
function addDays(date, amount) { const d = new Date(date); d.setDate(d.getDate()+amount); return d; }
function formatSlot(time) { return String(time).slice(0,5).replace(":", "h"); }
function timeToMinutes(value) { const [h,m] = String(value).slice(0,5).split(":").map(Number); return h*60+m; }
function minutesToTime(total) { const mins=Math.max(0,Math.min(total,23*60+59)); return `${pad(Math.floor(mins/60))}:${pad(mins%60)}`; }
function emptyDay() { return { wholeDay:false, blockedSlots:[], customSlots:[], note:"" }; }
function getDayData(key) { return schedule[key] || emptyDay(); }
function getBlocks(key) { return publicBlocks[key] || []; }
function setSync(text, error=false) { if (!$('syncStatus')) return; $('syncStatus').textContent=text; $('syncStatus').classList.toggle('error',error); }
function message(text, isError=false) { if (!$('saveMessage')) return; $('saveMessage').textContent=text; $('saveMessage').classList.toggle('error',isError); }
function makeBusinessSlots(startHour, endHour) {
  const slots=[];
  for (let hour=startHour; hour<=endHour; hour++) {
    slots.push(`${pad(hour)}:00`);
    if (hour<endHour) { slots.push(`${pad(hour)}:15`); slots.push(`${pad(hour)}:30`); }
  }
  return slots;
}
function makeCustomSlots(start, end) {
  const s=timeToMinutes(start), e=timeToMinutes(end);
  if (!Number.isFinite(s)||!Number.isFinite(e)||e<=s) return [];
  const slots=[];
  for (let mins=s; mins<=e; mins+=15) {
    const minute=mins%60;
    if (minute===0 || minute===15 || minute===30 || mins===e) slots.push(minutesToTime(mins));
  }
  if (slots[slots.length-1]!==minutesToTime(e)) slots.push(minutesToTime(e));
  return [...new Set(slots)];
}
function easterSunday(year) {
  const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3);
  const h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451);
  const month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1;
  return new Date(year,month-1,day);
}
function southAfricanPublicHolidays(year) {
  const easter=easterSunday(year);
  const holidays=[
    {date:new Date(year,0,1),name:"New Year's Day"},{date:new Date(year,2,21),name:"Human Rights Day"},
    {date:addDays(easter,-2),name:"Good Friday"},{date:addDays(easter,1),name:"Family Day"},
    {date:new Date(year,3,27),name:"Freedom Day"},{date:new Date(year,4,1),name:"Workers' Day"},
    {date:new Date(year,5,16),name:"Youth Day"},{date:new Date(year,7,9),name:"National Women's Day"},
    {date:new Date(year,8,24),name:"Heritage Day"},{date:new Date(year,11,16),name:"Day of Reconciliation"},
    {date:new Date(year,11,25),name:"Christmas Day"},{date:new Date(year,11,26),name:"Day of Goodwill"}
  ];
  const expanded=[...holidays];
  holidays.forEach(h=>{ if(h.date.getDay()===0) expanded.push({date:addDays(h.date,1),name:`${h.name} (observed)`}); });
  return expanded;
}
function automaticHolidayFor(key) {
  const d=parseISODate(key);
  return southAfricanPublicHolidays(d.getFullYear()).find(h=>isoDate(h.date)===key)||null;
}
function holidayInfoFor(key) {
  const override=holidayOverrides[key];
  const auto=automaticHolidayFor(key);
  if (override?.mode==='normal') return null;
  if (override?.mode==='closed') return {name:override.name||auto?.name||'Public holiday', closed:true, customSlots:[]};
  if (override?.mode==='holiday') return {name:override.name||auto?.name||'Public holiday', closed:false, customSlots:override.customSlots||[]};
  return auto ? {name:auto.name, closed:false, customSlots:[]} : null;
}
function baseAvailabilityForDay(key) {
  const date=parseISODate(key);
  const dayData=getDayData(key);
  const holiday=holidayInfoFor(key);
  let closed=false, slots=[], label='', holidayName='';
holidayName=holiday?.name||'';
 if(dayData.customSlots?.length){slots=[...dayData.customSlots].sort();label='Custom hours'}
 else if(holiday?.closed||[0,6].includes(date.getDay())){closed=true;label='Closed'}
 else{slots=holiday?.customSlots?.length?holiday.customSlots:makeBusinessSlots(9,19);label='Business hours'}
  return { closed, holiday:!!holiday, holidayName, label, slots };
}
function allSlotsForDay(key) { return baseAvailabilityForDay(key).slots; }
function slotInsideConfirmedRange(key,time) {
  const m=timeToMinutes(time);
  return getBlocks(key).some(b=>m>=timeToMinutes(b.startTime) && m<timeToMinutes(b.endTime));
}
function slotIsBlocked(key,time) {
  const day=getDayData(key);
  return day.wholeDay || (day.blockedSlots||[]).includes(time) || slotInsideConfirmedRange(key,time);
}
function availablePointSlots(key) {
  return publicStarts(key).filter(t=>!rangeConflicts(key,t,minutesToTime(timeToMinutes(t)+publicDuration+settings.defaultBufferMinutes)));
}
function publicStarts(key){
  const close=getDayCloseMinutes(key);
  return allSlotsForDay(key).filter(t=>{
    const delta=(Date.parse(key+'T'+t+':00+02:00')-Date.now())/60000;
    return timeToMinutes(t)+publicDuration<=close && delta>=settings.minNoticeMinutes && key<=isoDate(addDays(new Date(),settings.maxAdvanceDays));
  });
}
function statusForDay(key) {
  const base=baseAvailabilityForDay(key);
  if (base.closed) return 'closed';
  const day=getDayData(key);
  if (day.wholeDay) return 'blocked';
  const slots=publicStarts(key), available=availablePointSlots(key);
  if (!available.length) return 'blocked';
  if (available.length<slots.length) return 'partial';
  return base.holiday ? 'holiday' : 'available';
}
const NOTE_STICKER_RE = /^\s*\[\[sticker:([^\]]+)\]\]\s*/;
function parseDayNote(value) {
  const raw=String(value||'');
  const match=raw.match(NOTE_STICKER_RE);
  return {sticker:match?match[1]:'', text:raw.replace(NOTE_STICKER_RE,'').trim()};
}
function noteForStorage(text, sticker) {
  const clean=String(text||'').trim();
  return sticker ? `[[sticker:${sticker}]] ${clean}`.trim() : clean;
}
function publicStickerForDay(key) {
  return parseDayNote(getDayData(key).note||'').sticker;
}
function publicNoteForDay(key) {
  const dayNote=parseDayNote(getDayData(key).note||'').text;
  const holidayNote=parseDayNote(holidayOverrides[key]?.publicNote||'').text;
  const blockNotes=getBlocks(key).map(b=>parseDayNote(b.publicNote||'').text).filter(Boolean);
  return [...new Set([dayNote,holidayNote,...blockNotes].filter(Boolean))].join(' ');
}
function calendarDates(monthDate) {
  const first=new Date(monthDate.getFullYear(),monthDate.getMonth(),1),start=new Date(first);
  start.setDate(first.getDate()-((first.getDay()+6)%7));
  return Array.from({length:42},(_,i)=>{ const d=new Date(start); d.setDate(start.getDate()+i); return d; });
}
async function loadPublicData() {
  if (!db) return;
  setSync('Syncing…');
  const [daysRes,blocksRes,holidaysRes,settingsRes,locationsRes]=await Promise.all([
    db.from('public_schedule_days').select('day,whole_day,blocked_slots,custom_slots,public_note'),
    db.from('public_schedule_blocks').select('appointment_id,day,start_time,end_time,kind,public_note'),
    db.from('holiday_overrides').select('day,name,mode,custom_slots,public_note'),
    db.from('schedule_settings').select('default_buffer_minutes,min_notice_minutes,max_advance_days').eq('id',1).maybeSingle(),
    db.from('daily_locations').select('day,location')
  ]);
  const firstError=[daysRes.error,blocksRes.error,holidaysRes.error,settingsRes.error,locationsRes.error].find(Boolean);
  if (firstError) { console.error(firstError); setSync('Upgrade SQL required',true); return; }
  schedule={};
  (daysRes.data||[]).forEach(r=>schedule[r.day]={wholeDay:!!r.whole_day,blockedSlots:r.blocked_slots||[],customSlots:r.custom_slots||[],note:r.public_note||''});
  publicBlocks={};
  (blocksRes.data||[]).forEach(r=>{ (publicBlocks[r.day] ||= []).push({id:r.appointment_id,startTime:String(r.start_time).slice(0,5),endTime:String(r.end_time).slice(0,5),kind:r.kind,publicNote:r.public_note||''}); });
  holidayOverrides={};
  (holidaysRes.data||[]).forEach(r=>holidayOverrides[r.day]={name:r.name||'',mode:r.mode,customSlots:r.custom_slots||[],publicNote:r.public_note||''});
  if (settingsRes.data) settings={defaultBufferMinutes:settingsRes.data.default_buffer_minutes,minNoticeMinutes:settingsRes.data.min_notice_minutes,maxAdvanceDays:settingsRes.data.max_advance_days};
  dailyLocations={}; (locationsRes.data||[]).forEach(r=>dailyLocations[r.day]=r.location);
  setSync('Live');
  renderPublic();
  if ($('adminModal') && !$('adminModal').classList.contains('hidden')) { await refreshAdminData(false); }
}
function subscribeRealtime() {
  if (!db) return;
  ['public_schedule_days','public_schedule_blocks','holiday_overrides','schedule_settings','daily_locations'].forEach(table=>{
    const ch=db.channel(`live-${table}`).on('postgres_changes',{event:'*',schema:'public',table},()=>loadPublicData()).subscribe();
    realtimeChannels.push(ch);
  });
}
function renderCalendar(gridId,labelId,monthDate,selectedKey,handler,isAdmin=false) {
  $(labelId).textContent=monthText(monthDate);
  const grid=$(gridId); grid.innerHTML=''; const todayKey=isoDate(new Date());
  calendarDates(monthDate).forEach(date=>{
    const key=isoDate(date),base=baseAvailabilityForDay(key),status=isAdmin?(base.closed?'closed':getDayData(key).wholeDay?'blocked':getDayData(key).blockedSlots.length||getBlocks(key).length?'partial':base.holiday?'holiday':'available'):statusForDay(key),note=publicNoteForDay(key);
    const btn=document.createElement('button'); btn.type='button'; btn.dataset.date=key;
    btn.className=['day',sameMonth(date,monthDate)?'':'outside',key===selectedKey?'selected':'',key===todayKey?'today':'',note?'has-note':'',status].filter(Boolean).join(' ');
    btn.title=[base.holidayName||base.label,note].filter(Boolean).join(' — ');
    btn.innerHTML=`<span class="day-number">${date.getDate()}</span>${base.holiday?'<span class="holiday-star" aria-label="Public holiday">★</span>':''}${note?'<span class="note-indicator" aria-label="Public note"></span>':''}<span class="day-status"></span>`;
    btn.addEventListener('click',()=>handler(key));
    grid.appendChild(btn);
  });
}
function renderPublic() {
  if (!$('calendarGrid')) return;
  renderCalendar('calendarGrid','monthLabel',viewDate,selectedDate,key=>{selectedDate=key;viewDate=startOfMonth(parseISODate(key));renderPublic();});
  $('selectedDateLabel').textContent=prettyDate(selectedDate);
  const wrap=$('publicSlots'); wrap.innerHTML='';
  const base=baseAvailabilityForDay(selectedDate), day=getDayData(selectedDate), note=publicNoteForDay(selectedDate), noteBox=$('publicNote');
  if (note || publicStickerForDay(selectedDate)) {
    const sticker=publicStickerForDay(selectedDate);
    noteBox.innerHTML=`<strong>Client Notice</strong>${sticker?`<span class="public-note-sticker" aria-hidden="true">${escapeHtml(sticker)}</span>`:''}<p></p>`;
    noteBox.querySelector('p').textContent=note;
    noteBox.classList.remove('hidden');
  }
  else { noteBox.innerHTML=''; noteBox.classList.add('hidden'); }
  if (base.holiday) { const n=document.createElement('div'); n.className='holiday-notice'; n.innerHTML=`<strong>${escapeHtml(base.holidayName)}</strong><span>${base.closed?'Closed for this holiday':base.label}</span>`; wrap.appendChild(n); }
  if (base.closed) { wrap.insertAdjacentHTML('beforeend','<div class="empty-state"><strong>Closed</strong><br>No appointment times are available on this date.</div>'); return; }
  if (day.wholeDay) { wrap.insertAdjacentHTML('beforeend','<div class="empty-state">This date is unavailable.</div>'); return; }
  const available=availablePointSlots(selectedDate);
  if (!available.length) { wrap.insertAdjacentHTML('beforeend','<div class="empty-state">No appointment times are available on this date.</div>'); return; }
  available.forEach(time=>{ const el=document.createElement('div'); el.className='slot'; el.textContent=formatSlot(time); wrap.appendChild(el); });
}
function openModal(id) { $(id).classList.remove('hidden'); document.body.style.overflow='hidden'; }
function closeModal(id) { $(id).classList.add('hidden'); if(!document.querySelector('.modal:not(.hidden)')) document.body.style.overflow=''; }
qsa('[data-close]').forEach(b=>b.addEventListener('click',()=>closeModal(b.dataset.close)));
qsa('.modal').forEach(m=>m.addEventListener('click',e=>{if(e.target===m) closeModal(m.id);}));
async function currentUser() { if(!db)return null; const {data}=await db.auth.getUser(); return data.user||null; }
async function isAuthorizedAdmin(user) {
  if (!user?.email) return false;
  const {data,error}=await db.from('schedule_admins').select('email,active').eq('email',user.email.toLowerCase()).maybeSingle();
  return !error && !!data?.active;
}
$('therapistBtn')?.addEventListener('click',async()=>{ if(!db){
    $('setupBanner').classList.remove('hidden');
    $('loginError').textContent='Preview only. Connect Supabase in config.js to enable sign-in and recovery.';
    $('loginPassword').disabled=true;
    $('loginForm').querySelector('[type=submit]').disabled=true;
    openModal('loginModal');return;
  } const u=await currentUser(); if(u && await isAuthorizedAdmin(u)) openAdmin(); else openModal('loginModal'); });
$('loginForm')?.addEventListener('submit',async e=>{
  e.preventDefault(); if(!db)return; $('loginError').textContent='';
  const {error}=await db.auth.signInWithPassword({email:$('loginEmail').value.trim(),password:$('loginPassword').value});
  if(error){$('loginError').textContent='Incorrect email or password.';return;}
  const user=await currentUser();
  if(!await isAuthorizedAdmin(user)){await db.auth.signOut();$('loginError').textContent='This account is not authorised for the schedule.';return;}
  touch();$('loginPassword').value=''; closeModal('loginModal');
  if(pendingAlertOpenRequested){pendingAlertOpenRequested=false;await openAdmin();activateBookingsTab();}
  else openAdmin();
});
$('logoutBtn')?.addEventListener('click',async()=>{resetClients();await db.auth.signOut();location.reload();reportSequence++;reportReady=false;appointments=[];$('bookingReport').textContent='';closeModal('adminModal');});
let reportReady=false, reportSequence=0;
async function loadAppointments() {
  const version=++reportSequence, rows=[]; let expected=Infinity;
  for(;;){
    const {data,error,count}=await db.from('appointments').select('*',rows.length===0?{count:'exact'}:{})
      .order('day',{ascending:true}).order('start_time',{ascending:true}).order('id',{ascending:true})
      .range(rows.length,rows.length+499);
    if(version!==reportSequence)return;
    if(error){reportReady=false;message('Could not load bookings. Please reconnect and try again.',true);return}
    if(!data?.length)break;
    if(Number.isInteger(count))expected=count;
    rows.push(...data);
    if(rows.length>=expected)break;

  }
  appointments=rows;reportReady=true;
}
async function loadHistory() {
  const {data,error}=await db.from('schedule_audit').select('id,table_name,action,record_key,actor_email,changed_at,old_row,new_row').order('changed_at',{ascending:false}).limit(60);
  if(!error) historyRows=data||[];
}
async function refreshAdminData(render=true) {
  await Promise.all([loadAppointments(),loadHistory(),loadDesk()]);
  if(render) { await loadAdminDraft(); renderAdmin(); renderBookingsPanels(); renderSettings(); renderHistory(); updateAlertSettingsUI(); }
  else { renderBookingsPanels(); renderHistory(); updateAlertSettingsUI(); }
}
const alertSounds=new Map([
  ['original','notification.wav'],['bubbles','tones/bubbles.mp3'],
  ['trumpets','tones/trumpets.mp3'],['bells','tones/bells.mp3'],['marimba','tones/marimba.mp3']
]);
const tonePicker=$('alertTone'),volumeSlider=$('toneVolume');
const savedTone=localStorage.getItem('jade_alert_tone');
tonePicker.value=alertSounds.has(savedTone)?savedTone:'original';
const savedLevel=Number(localStorage.getItem('jade_alert_volume')??80);
volumeSlider.value=String(Number.isFinite(savedLevel)&&savedLevel>=0&&savedLevel<=100?savedLevel:80);
function applyLevel(){
  $('toneLevel').textContent=volumeSlider.value+'%';
  if(bookingAlertAudio)bookingAlertAudio.volume=Number(volumeSlider.value)/100;
}
applyLevel();
function rememberTone(key,value){
  try{localStorage.setItem(key,value);$('toneFeedback').textContent='Saved on this device.'}
  catch{$('toneFeedback').textContent='Device storage unavailable. This setting applies until you reload.'}
}
function ensureBookingAlertAudio(){
  if(!bookingAlertAudio){
    bookingAlertAudio=new Audio(alertSounds.get(tonePicker.value)||'notification.wav');
    bookingAlertAudio.preload='auto';
    applyLevel();
  }
  return bookingAlertAudio;
}
async function playBookingAlertSound(preview=false){
  if(!preview&&!bookingAlertSoundEnabled)return;
  if(Number(volumeSlider.value)===0){if(preview)$('toneFeedback').textContent='Raise the volume to preview.';return}
  try{
    const audio=ensureBookingAlertAudio();
    audio.currentTime=0;
    await audio.play();
    if(preview)$('toneFeedback').textContent=bookingAlertSoundEnabled?'Playing preview.':'Preview only. Alerts are muted.';
  }catch(error){
    if(error.name!=='AbortError')$('toneFeedback').textContent='Could not play this tone. Check your connection and tap Preview again.';
  }
}
tonePicker.onchange=()=>{
  bookingAlertAudio?.pause();
  bookingAlertAudio=null;
  rememberTone('jade_alert_tone',tonePicker.value);
  ensureBookingAlertAudio();
};
volumeSlider.oninput=()=>{applyLevel();rememberTone('jade_alert_volume',volumeSlider.value);updateAlertSettingsUI()};
$('tonePreview').onclick=()=>playBookingAlertSound(true);
function notificationPermissionText() {
  if (!('Notification' in window)) return 'Device notifications are not supported by this browser.';
  if (Notification.permission==='granted') return 'Device notifications are allowed.';
  if (Notification.permission==='denied') return 'Device notifications are blocked in browser settings.';
  return 'Device notification permission has not been granted yet.';
}
function updateAlertSettingsUI() {
  const title=$('alertStatusTitle'), text=$('alertStatusText'), enable=$('enableAlertsBtn'), sound=$('toggleAlertSoundBtn');
  if (!title || !text) return;
  if (bookingAlertsEnabled) {
    title.textContent='In-app alerts enabled';
    text.textContent=`In-app pending-booking popups are on. ${bookingAlertSoundEnabled&&Number(volumeSlider.value)>0?'In-app sound is on.':'In-app sound is muted.'} ${notificationPermissionText()}`;
    if(enable) enable.textContent='Enable or refresh push';
  } else {
    title.textContent='Booking alerts are off';
    text.textContent=`Enable alerts on this device to receive pending-booking popups. ${notificationPermissionText()}`;
    if(enable) enable.textContent='Enable Booking Alerts';
  }
  if(sound) sound.textContent=bookingAlertSoundEnabled?'Mute in-app sound':'Unmute in-app sound';
}
function dismissBookingAlert() {
  if(bookingAlertDismissTimer) clearTimeout(bookingAlertDismissTimer);
  bookingAlertDismissTimer=null;
  $('bookingAlertPopup')?.classList.add('hidden');
}
async function showPendingBookingAlert(appointment,{test=false}={}) {
  if (!test && (!bookingAlertsEnabled || $('adminModal').classList.contains('hidden') || appointment?.status!=='pending')) return;
  if (!test && appointment?.id && alertedPendingIds.has(String(appointment.id))) return;
  if (!test && appointment?.id) alertedPendingIds.add(String(appointment.id));
  currentAlertAppointmentId=appointment?.id||null;
  const title=$('bookingAlertTitle'), details=$('bookingAlertDetails'), popup=$('bookingAlertPopup');
  const start=String(appointment?.start_time||'09:00').slice(0,5);
  if(title) title.textContent=test?'In-app test alert':(appointment?.client_name||'New pending booking');
  if(details) details.textContent=test
    ? 'This is how a new pending booking will appear.'
    : `${prettyDate(appointment.day)} at ${formatSlot(start)}${appointment.service?` · ${appointment.service}`:''}`;
  popup?.classList.remove('hidden');
  if(bookingAlertDismissTimer) clearTimeout(bookingAlertDismissTimer);
  bookingAlertDismissTimer=setTimeout(dismissBookingAlert,test?9000:20000);
  await playBookingAlertSound();
  if(navigator.vibrate && !test) navigator.vibrate([160,70,160]);

}
function activateBookingsTab(){activateAdminTab('bookings');}
async function openPendingBookings(appointmentId=null) {
  const user=await currentUser();
  if(!user || !await isAuthorizedAdmin(user)) {
    pendingAlertOpenRequested=true;
    openModal('loginModal');
    return;
  }
  if($('adminModal')?.classList.contains('hidden')) await openAdmin();
  else await loadAppointments();
  activateBookingsTab();
  dismissBookingAlert();
  const targetId=appointmentId||currentAlertAppointmentId;
  if(targetId){
    setTimeout(()=>{
      const card=document.querySelector(`[data-admin-panel="bookings"] [data-appointment-id="${CSS.escape(String(targetId))}"]`);
      if(card){card.classList.add('alert-highlight');card.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>card.classList.remove('alert-highlight'),2600);}
    },60);
  } else $('pendingRequests')?.scrollIntoView({behavior:'smooth',block:'start'});
}
$('enableAlertsBtn')?.addEventListener('click',enableBookingAlerts);
$('toggleAlertSoundBtn')?.addEventListener('click',async()=>{
  bookingAlertSoundEnabled=!bookingAlertSoundEnabled;
  localStorage.setItem('jade_booking_alert_sound',String(bookingAlertSoundEnabled));
  updateAlertSettingsUI();
  if(bookingAlertSoundEnabled) await playBookingAlertSound();else bookingAlertAudio?.pause();
});
$('testAlertBtn')?.addEventListener('click',()=>showPendingBookingAlert({id:'test',status:'pending',day:isoDate(new Date()),start_time:'09:00',service:'Test appointment',client_name:'Test client'},{test:true}));
$('dismissBookingAlertBtn')?.addEventListener('click',dismissBookingAlert);
$('viewBookingAlertBtn')?.addEventListener('click',()=>openPendingBookings(currentAlertAppointmentId));
if('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message',event=>{
  if(event.data?.type==='OPEN_PENDING_BOOKINGS') openPendingBookings(event.data.appointmentId||null);
});
document.addEventListener('pointerdown',async function primeBookingAudio(){
  document.removeEventListener('pointerdown',primeBookingAudio);
  if(!bookingAlertsEnabled || !bookingAlertSoundEnabled) return;
  try{
    const audio=ensureBookingAlertAudio();
    audio.muted=true;
    try{await audio.play();audio.pause();audio.currentTime=0}
    finally{audio.muted=false}
  }catch(error){console.info('Alert audio will unlock when Enable Alerts or Test Alert is used.',error);}
},{passive:true});
function subscribeAdminRealtime() {
  if (!db || adminRealtimeSubscribed) return;
  adminRealtimeSubscribed = true;
  const appointmentsChannel=db.channel('admin-appointments-live')
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'appointments'},async payload=>{
      await Promise.all([loadAppointments(),loadDesk()]);
      renderBookingsPanels();
      const appointment=payload.new;
      if(appointment?.status==='pending') await showPendingBookingAlert(appointment);
    })
    .on('postgres_changes',{event:'UPDATE',schema:'public',table:'appointments'},async()=>{await loadAppointments();renderBookingsPanels();})
    .on('postgres_changes',{event:'DELETE',schema:'public',table:'appointments'},async()=>{await loadAppointments();renderBookingsPanels();})
    .subscribe();
  const historyChannel=db.channel('admin-history-live').on('postgres_changes',{event:'*',schema:'public',table:'schedule_audit'},async()=>{await loadHistory();renderHistory();}).subscribe();
  realtimeChannels.push(appointmentsChannel,historyChannel);
}
async function openAdmin() {
  adminViewDate=startOfMonth(parseISODate(adminSelectedDate));
  activateAdminTab('home',{scroll:false});
  subscribeAdminRealtime();
  await refreshAdminData(false); await loadAdminDraft(); renderAdmin(); renderBookingsPanels(); renderSettings(); renderHistory(); updateAlertSettingsUI(); openModal('adminModal');
}
async function loadAdminDraft() {
  const src=getDayData(adminSelectedDate);
  adminDraft={wholeDay:!!src.wholeDay,blockedSlots:[...(src.blockedSlots||[])],customSlots:[...(src.customSlots||[])],note:src.note||''};
}
function autoInfoText(key) {
  const base=baseAvailabilityForDay(key), autoHoliday=automaticHolidayFor(key), override=holidayOverrides[key];
  if (override?.mode==='normal') return `<strong>Holiday override: normal day</strong><span>${base.label}</span>`;
  if (base.holiday) return `<strong>${escapeHtml(base.holidayName)}</strong><span>${base.closed?'Closed by holiday override':base.label}</span>`;
  if (adminDraft?.customSlots?.length) return `<strong>Custom hours</strong><span>${formatSlot(adminDraft.customSlots[0])} – ${formatSlot(adminDraft.customSlots.at(-1))}</span>`;
  if (base.closed) return '<strong>Automatic off day</strong><span>Closed on Saturdays and Sundays.</span>'; 
  return `<strong>${base.label}</strong><span>${formatSlot(base.slots[0])} – ${formatSlot(base.slots.at(-1))}</span>`;
}
function renderAdmin() {
  renderCalendar('adminCalendarGrid','adminMonthLabel',adminViewDate,adminSelectedDate,async key=>{adminSelectedDate=key;adminViewDate=startOfMonth(parseISODate(key));await loadAdminDraft();renderAdmin();renderBookingsPanels();},true);
  $('adminSelectedDateLabel').textContent=prettyDate(adminSelectedDate);
  if($('dailyLocationDateLabel')) $('dailyLocationDateLabel').textContent=prettyDate(adminSelectedDate);
  if($('dailyLocationChoice')) { const saved=dailyLocations[adminSelectedDate]||''; const known=['Rosebank']; $('dailyLocationChoice').value=known.includes(saved)?saved:(saved?'__other__':''); $('dailyLocationOtherWrap')?.classList.toggle('hidden',!saved||known.includes(saved)); if($('dailyLocationOther')) $('dailyLocationOther').value=saved&&!known.includes(saved)?saved:''; if($('dailyLocationStatus')) $('dailyLocationStatus').textContent=saved?`Saved location: ${saved}`:'No location has been set for this date.'; }
  $('autoHoursInfo').innerHTML=autoInfoText(adminSelectedDate);
  $('blockWholeDay').checked=adminDraft.wholeDay;
  $('dayNote').value=parseDayNote(adminDraft.note||'').text; $('daySticker').value=parseDayNote(adminDraft.note||'').sticker; updateStickerPicker();
  const custom=adminDraft.customSlots||[];
  $('useCustomHours').checked=custom.length>0;
  if(custom.length){$('customOpen').value=custom[0];$('customClose').value=custom.at(-1);}
  const h=holidayOverrides[adminSelectedDate];
  $('holidayMode').value=h?.mode||'automatic'; $('holidayName').value=h?.name||automaticHolidayFor(adminSelectedDate)?.name||'';
  renderAdminSlotsOnly(); renderAdminBookingOptions(); renderDayAppointments();
}
function editableSlotsForDraft() {
  if(adminDraft.customSlots?.length) return adminDraft.customSlots;
  const base=baseAvailabilityForDay(adminSelectedDate);
  return base.slots;
}
function renderAdminSlotsOnly() {
  const wrap=$('adminSlots'); wrap.innerHTML=''; const slots=editableSlotsForDraft(); const blocked=new Set(adminDraft.blockedSlots||[]);
  if(!slots.length){wrap.innerHTML='<div class="empty-state">No hours to edit. Turn on custom hours to open this date.</div>';return;}
  slots.forEach(time=>{const b=document.createElement('button');b.type='button';b.textContent=formatSlot(time);b.disabled=adminDraft.wholeDay;b.className='admin-slot'+(blocked.has(time)?' is-blocked':'');b.onclick=()=>{const s=new Set(adminDraft.blockedSlots);s.has(time)?s.delete(time):s.add(time);adminDraft.blockedSlots=[...s].sort();renderAdminSlotsOnly();renderAdminBookingOptions();};wrap.appendChild(b);});
}
function renderAdminBookingOptions() {
  const starts=adminDraft.wholeDay?[]:[...new Set(editableSlotsForDraft())].sort(),close=adminDraft.wholeDay?0:(editableSlotsForDraft().length?timeToMinutes(editableSlotsForDraft().at(-1)):0);
  const manualSel=$('manualBlockStart');
  if($('manualDialog').open)refreshManualStarts();
  if(manualSel){const prev=manualSel.value;manualSel.innerHTML='<option value="">Choose time</option>';starts.forEach(t=>{if(!slotIsBlocked(adminSelectedDate,t)){const o=document.createElement('option');o.value=t;o.textContent=formatSlot(t);manualSel.appendChild(o);}});if([...manualSel.options].some(o=>o.value===prev))manualSel.value=prev;}
}
function selectedDayAppointments() { return appointments.filter(a=>a.day===adminSelectedDate && (a.kind==='booking'||a.status!=='cancelled')).sort((a,b)=>String(a.start_time).localeCompare(String(b.start_time))); }
function appointmentCard(a, includeActions=true) {
  const div=document.createElement('article'); div.className=`appointment-card status-${a.status}`; div.dataset.appointmentId=String(a.id||'');
  const end=String(a.end_time).slice(0,5), blocked=String(a.blocked_until_time).slice(0,5), start=String(a.start_time).slice(0,5);
  div.innerHTML=`<div><strong>${a.kind==='manual_block'?'Manual block':escapeHtml(a.service||'Appointment')}</strong><span>${prettyDate(a.day)} · ${formatSlot(start)}–${formatSlot(end)}${blocked!==end?` · buffer until ${formatSlot(blocked)}`:''}</span>${a.client_name?`<small>${escapeHtml(a.client_name)}${a.client_phone?` · ${escapeHtml(a.client_phone)}`:''}</small>`:''}${a.client_notes?`<small>${escapeHtml(a.client_notes)}</small>`:''}</div><span class="status-pill">${a.status}</span>`;
  decorate(div,a,includeActions);return div; }
function actionButton(text,fn){const b=document.createElement('button');b.type='button';b.className='admin-outline small-action';b.textContent=text;b.onclick=fn;return b;}
function escapeHtml(v){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}
function renderDayAppointments(){const w=$('dayAppointments');if(!w)return;w.innerHTML='';const rows=selectedDayAppointments();if(!rows.length){w.innerHTML='<div class="empty-state compact">No bookings or time blocks on this date.</div>';return;}rows.forEach(a=>w.appendChild(appointmentCard(a)));}
/* Reports use the date of the visit, stored as a Johannesburg calendar date. */
function bookingReport(rows) {
  const blank=()=>({confirmed:0,completed:0,pending:0,cancelled:0,count:0,value:0,unknown:0});
  const years=new Map(),all=blank();
  for(const row of rows){
    if(row.kind!=='booking'||!['confirmed','completed','pending','cancelled'].includes(row.status))continue;
    if(!/^\d{4}-(0[1-9]|1[0-2])-\d\d$/.test(row.day))continue;
    const year=row.day.slice(0,4),month=Number(row.day.slice(5,7))-1;
    if(!years.has(year))years.set(year,{total:blank(),months:Array.from({length:12},blank)});
    const period=years.get(year);
    const rate=String(row.service||'').match(/\bR\s*(\d+(?:[ ,\u00a0\u202f]\d{3})*)(?:\.00)?\s*$/i);
    for(const part of [all,period.total,period.months[month]]){
      part[row.status]++;
      if(row.status==='confirmed'||row.status==='completed'){
        part.count++;
        if(rate)part.value+=Number(rate[1].replace(/\D/g,''));
        else part.unknown++;
      }
    }
  }
  return {years,all,blank};
}
const reportMonths=['January','February','March','April','May','June','July','August','September','October','November','December'];
const reportToday=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Johannesburg',year:'numeric',month:'2-digit'}).formatToParts(new Date());
const reportYear=reportToday.find(p=>p.type==='year').value;
let chosenYear=reportYear,chosenMonth=Number(reportToday.find(p=>p.type==='month').value)-1;
function showBookingReport(){
  const panel=$('bookingReport');
  if(!panel)return;
  if(!reportReady){panel.textContent='Booking totals are unavailable until the schedule syncs.';return}
  const {years,all,blank}=bookingReport(appointments);
  const options=[...new Set([reportYear,...years.keys()])].sort().reverse();
  if(!options.includes(chosenYear))chosenYear=reportYear;
  const year=years.get(chosenYear)||{months:Array.from({length:12},blank),total:blank()};
  const month=year.months[chosenMonth];
  const money=b=>'R'+b.value.toLocaleString('en-ZA')+(b.unknown?'*':'');
  const card=(label,b)=>`<div class="period-card"><span>${label}</span><strong>${b.count} ${b.count===1?'booking':'bookings'}</strong><span>${money(b)}</span></div>`;
  const opts=(values,current)=>values.map(v=>`<option ${v===current?'selected':''}>${v}</option>`).join('');
  const expanded=panel.querySelector('details')?.open;
  panel.innerHTML=`<h3>Booking totals</h3>
    <div class="report-controls"><label>Month<select id="reportMonth">${opts(reportMonths,reportMonths[chosenMonth])}</select></label>
    <label>Year<select id="reportYear">${opts(options,chosenYear)}</select></label></div>
    <div class="period-grid" aria-live="polite">${card(reportMonths[chosenMonth]+' '+chosenYear,month)}${card('Full year · '+chosenYear,year.total)}</div>
    <div class="period-status">${['confirmed','completed','pending','cancelled'].map(k=>`<span>${k} <b>${month[k]}</b></span>`).join('')}</div>
    <p>Totals include confirmed and completed visits by appointment date. Values use the booked rates and do not indicate payment.</p>
    <details ${expanded?'open':''}><summary>All months in ${chosenYear}</summary>
    <table><thead><tr><th>Month</th><th>Bookings</th><th>Value</th></tr></thead><tbody>
    ${year.months.map((b,i)=>`<tr class="${chosenMonth===i?'active-period':''}"><th scope="row">${reportMonths[i]}</th><td>${b.count}</td><td>${money(b)}</td></tr>`).join('')}
    </tbody><tfoot><tr><th>${chosenYear}</th><td>${year.total.count}</td><td>${money(year.total)}</td></tr></tfoot></table></details>
    <p class="lifetime">All time <b>${all.count} · ${money(all)}</b></p>
    ${all.unknown?'<p>* Bookings without a saved price are counted but excluded from the amount.</p>':''}`;
  for(const id of ['reportYear','reportMonth'])$(id).onchange=()=>{
    chosenYear=$('reportYear').value;chosenMonth=$('reportMonth').selectedIndex;
    showBookingReport();finance();$(id).focus({preventScroll:true});
  };
}

function renderBookingsPanels(){
  drawDesk();
  renderClients();
  showBookingReport();
  const pending=$('pendingRequests'), upcoming=$('upcomingAppointments'); if(!pending||!upcoming)return;
  const pend=appointments.filter(a=>a.status==='pending').sort((a,b)=>`${a.day}${a.start_time}`.localeCompare(`${b.day}${b.start_time}`));
  $('pendingCount').textContent=String(pend.length); pending.innerHTML=''; upcoming.innerHTML='';
  if(!pend.length) pending.innerHTML='<div class="empty-state compact">No pending website requests.</div>'; else pend.forEach(a=>pending.appendChild(appointmentCard(a)));
  const today=isoDate(new Date()), conf=appointments.filter(a=>a.kind==='booking'&&a.status==='confirmed'&&a.day>=today).sort((a,b)=>`${a.day}${a.start_time}`.localeCompare(`${b.day}${b.start_time}`));
  if(!conf.length) upcoming.innerHTML='<div class="empty-state compact">No upcoming confirmed appointments.</div>'; else conf.forEach(a=>upcoming.appendChild(appointmentCard(a)));
  renderDayAppointments();
}
function renderSettings(){if(!$('settingBuffer'))return;$('settingBuffer').value=String(settings.defaultBufferMinutes);$('settingNotice').value=String(settings.minNoticeMinutes);$('settingAdvance').value=String(settings.maxAdvanceDays);$('bookingBuffer').value=String(settings.defaultBufferMinutes);}
function renderHistory(){const w=$('historyList');if(!w)return;w.innerHTML='';if(!historyRows.length){w.innerHTML='<div class="empty-state compact">No activity recorded yet.</div>';return;}historyRows.forEach(r=>{const el=document.createElement('article');el.className='history-item';const when=new Date(r.changed_at).toLocaleString('en-ZA',{dateStyle:'medium',timeStyle:'short'});el.innerHTML=`<strong>${escapeHtml(r.action)} · ${escapeHtml(r.table_name)}</strong><span>${escapeHtml(r.record_key)} · ${when}</span><small>${escapeHtml(r.actor_email||'system')}</small>`;w.appendChild(el);});}
$('blockWholeDay')?.addEventListener('change',e=>{adminDraft.wholeDay=e.target.checked;renderAdminSlotsOnly();});
$('dayNote')?.addEventListener('input',e=>adminDraft.note=noteForStorage(e.target.value,$('daySticker')?.value||''));
function blockTimes(predicate){const s=new Set(adminDraft.blockedSlots||[]);editableSlotsForDraft().filter(predicate).forEach(t=>s.add(t));adminDraft.blockedSlots=[...s].sort();renderAdminSlotsOnly();renderAdminBookingOptions();}
$('blockMorningBtn')?.addEventListener('click',()=>blockTimes(t=>timeToMinutes(t)<12*60));
$('blockAfternoonBtn')?.addEventListener('click',()=>blockTimes(t=>timeToMinutes(t)>=12*60));
$('restoreHoursBtn')?.addEventListener('click',()=>{adminDraft.wholeDay=false;adminDraft.blockedSlots=[];adminDraft.customSlots=[];$('blockWholeDay').checked=false;$('useCustomHours').checked=false;renderAdmin();message('Automatic hours restored in the editor. Click Save Day Changes.');});
$('useCustomHours')?.addEventListener('change',e=>{if(!e.target.checked){adminDraft.customSlots=[];renderAdminSlotsOnly();renderAdminBookingOptions();}});
$('applyCustomHoursBtn')?.addEventListener('click',()=>{if(!$('useCustomHours').checked){message('Turn on custom hours first.',true);return;}const slots=makeCustomSlots($('customOpen').value,$('customClose').value);if(slots.length<2){message('Choose a valid opening and closing time.',true);return;}adminDraft.customSlots=slots;adminDraft.blockedSlots=adminDraft.blockedSlots.filter(t=>slots.includes(t));renderAdminSlotsOnly();renderAdminBookingOptions();message(`Custom hours set to ${formatSlot(slots[0])}–${formatSlot(slots.at(-1))}. Save the day to publish them.`);});
async function saveHolidayOverride(){const mode=$('holidayMode').value,name=$('holidayName').value.trim();if(mode==='automatic'){const {error}=await db.from('holiday_overrides').delete().eq('day',adminSelectedDate);if(error)throw error;return;}const {error}=await db.from('holiday_overrides').upsert({day:adminSelectedDate,mode,name,custom_slots:[],public_note:'',updated_at:new Date().toISOString()},{onConflict:'day'});if(error)throw error;}
$('saveDayBtn')?.addEventListener('click',async()=>{
  try{$('saveDayBtn').disabled=true;message('Saving…');const payload={day:adminSelectedDate,whole_day:adminDraft.wholeDay,blocked_slots:[...new Set(adminDraft.blockedSlots)].sort(),custom_slots:[...new Set(adminDraft.customSlots||[])].sort(),public_note:noteForStorage(parseDayNote(adminDraft.note||'').text,$('daySticker')?.value||parseDayNote(adminDraft.note||'').sticker),private_note:noteForStorage(parseDayNote(adminDraft.note||'').text,$('daySticker')?.value||parseDayNote(adminDraft.note||'').sticker),updated_at:new Date().toISOString()};const {error}=await db.from('schedule_days').upsert(payload,{onConflict:'day'});if(error)throw error;await saveHolidayOverride();await loadPublicData();await loadAdminDraft();renderAdmin();message('Day changes saved.');setTimeout(()=>message(''),1800);}catch(e){console.error(e);message('Could not save. Run the upgrade SQL and check admin access.',true);}finally{$('saveDayBtn').disabled=false;}
});
$('clearDayBtn')?.addEventListener('click',async()=>{const [a,b]=await Promise.all([db.from('schedule_days').delete().eq('day',adminSelectedDate),db.from('holiday_overrides').delete().eq('day',adminSelectedDate)]);if(a.error||b.error){message('Could not clear this date.',true);return;}await loadPublicData();await loadAdminDraft();renderAdmin();message('Manual day settings cleared. Appointments were kept.');});
$('copyDayBtn')?.addEventListener('click',async()=>{const target=$('copyTargetDate').value;if(!target){message('Choose the date you want to copy to.',true);return;}const {error}=await db.from('schedule_days').upsert({day:target,whole_day:adminDraft.wholeDay,blocked_slots:[...adminDraft.blockedSlots],custom_slots:[...(adminDraft.customSlots||[])],public_note:noteForStorage(parseDayNote(adminDraft.note||'').text,$('daySticker')?.value||parseDayNote(adminDraft.note||'').sticker),private_note:noteForStorage(parseDayNote(adminDraft.note||'').text,$('daySticker')?.value||parseDayNote(adminDraft.note||'').sticker),updated_at:new Date().toISOString()},{onConflict:'day'});if(error){message('Could not copy this date.',true);return;}await loadPublicData();message(`Copied to ${prettyDate(target)}.`);});
$('blockRangeBtn')?.addEventListener('click',async()=>{const s=$('rangeStart').value,e=$('rangeEnd').value,n=$('rangeNote').value.trim();if(!s||!e){message('Choose both From and To dates.',true);return;}if(parseISODate(s)>parseISODate(e)){message('The From date must be before the To date.',true);return;}const rows=[];for(let d=parseISODate(s);d<=parseISODate(e);d=addDays(d,1)){rows.push({day:isoDate(d),whole_day:true,blocked_slots:[],custom_slots:[],public_note:n,private_note:n,updated_at:new Date().toISOString()});}const {error}=await db.from('schedule_days').upsert(rows,{onConflict:'day'});if(error){message('Could not block the date range.',true);return;}await loadPublicData();message(`Blocked ${rows.length} date${rows.length===1?'':'s'} with the public notice.`);});
function manualServiceLabel(duration){
  const name=$('bookingService').value;
  const price=name==='GFE Session'?(duration===90?2000:1500):(duration===90?1500:1100);
  return name+' · '+duration+' min · R'+price;
}
function refreshManualRate(){
  $('price').value=manualServiceLabel(Number($('bookingDuration').value)).split('R').pop();
  $('manualRate').textContent=manualServiceLabel(Number($('bookingDuration').value));
  quote();
}
$('bookingDuration').addEventListener('change',refreshManualRate);
$('bookingService').addEventListener('change',refreshManualRate);
refreshManualRate();
function getDayCloseMinutes(key){const slots=allSlotsForDay(key);return slots.length?timeToMinutes(slots.at(-1)):0;}
function rangeConflicts(key,start,end,skip=null){const sm=timeToMinutes(start),em=timeToMinutes(end);if(getDayData(key).wholeDay)return true;return (getDayData(key).blockedSlots||[]).some(t=>{const m=timeToMinutes(t);return m>=sm&&m<em;})||getBlocks(key).some(b=>b.id!==skip&&sm<timeToMinutes(b.endTime)&&em>timeToMinutes(b.startTime));}
function manualStarts(day,duration,buffer,skip=null){
  if(!day||getDayData(day).wholeDay)return [];
  const close=getDayCloseMinutes(day);
  return allSlotsForDay(day).filter(t=>{
    const end=timeToMinutes(t)+duration;
    return end<=close && end+buffer<1440 && !rangeConflicts(day,t,minutesToTime(end+buffer),skip);
  });
}
function refreshManualStarts(){
  const day=$('manualDate').value, select=$('bookingStart'), prev=select.value;
  const times=manualStarts(day,Number($('bookingDuration').value),Number($('bookingBuffer').value),editing?.id);
  select.innerHTML='<option value="">Choose time</option>';
  for(const t of times)select.appendChild(new Option(formatSlot(t),t));
  select.value=times.includes(prev)?prev:'';
  if(prev&&!times.includes(prev))$('manualStatus').textContent='The selected time no longer fits. Check for overlaps.';
  $('manualHint').textContent=times.length?'Times use saved schedule hours.':!day?'Choose a date.':getDayData(day).wholeDay||!allSlotsForDay(day).length?'Closed or blocked. Choose another date or save custom hours in Schedule.':'No time fits this duration and buffer. Try another date or duration.';
  $('addBookingBtn').disabled=!times.length||manualBusy;
}
let editing=null, manualBusy=false, known=new Map();
function number(id){return Number($(id).value)||0}
function quote(){
 const start=$('bookingStart').value;
 $('manualRate').textContent=$('bookingService').value+' · R'+(number('price')-number('discount'));
 $('finish').textContent=(start?'Ends '+formatSlot(minutesToTime(timeToMinutes(start)+number('bookingDuration')))+' · ':'')+'Total R'+(number('price')-number('discount'))+' · Balance R'+(number('price')-number('discount')-number('deposit')-number('paid'))+(number('repeat')>1?' · Payments apply only to first visit.':'');
}
function fillClient(a){
 $('bookingClient').value=a.client_name||'';$('bookingPhone').value=a.client_phone||'';
 if(a.service){
 const name=a.service.split(' · ')[0].replace(/\s*[-–(]?\s*\d+\s*min.*/i,'').trim();
 for(const [id,v] of [['bookingService',name],['bookingDuration',String(a.duration_minutes||60)]]){
 const field=$(id);if(![...field.options].some(o=>o.value===v))field.appendChild(new Option(v,v));field.value=v;
 }
 refreshManualRate();refreshManualStarts();
 }
}
function launchManual(a=null,mode='new',day=adminSelectedDate,time=''){
 if(manualBusy)return;
 editing=['edit','move'].includes(mode)?a:null;
 $('manualForm').reset();$('manualDate').value=editing?a.day:day;
 $('manualHeading').textContent=editing?(mode==='move'?'Reschedule':'Edit appointment'):'Add booking';
 $('addBookingBtn').textContent=editing?'Save changes':'Add confirmed booking';
 $('repeat').disabled=!!editing;$('repeat').value=1;
 const buffer=$('bookingBuffer'),value=String(editing?.buffer_minutes??settings.defaultBufferMinutes);
 if(![...buffer.options].some(o=>o.value===value))buffer.appendChild(new Option(value+' min',value));
 buffer.value=value;
 known=new Map([...clientGroups(appointments).values()].map(([v])=>[clientLabel(v),v]));
 $('known').innerHTML=[...known.keys()].map(k=>'<option value="'+escapeHtml(k)+'"></option>').join('');
 $('manualStatus').textContent='';refreshManualRate();
 if(a)fillClient(a);
 if(editing){
 const x=extra(a);
 $('manualNotes').value=a.client_notes||'';
 for(const id of ['discount','due','deposit','paid'])$(id).value=x[id]||0;
 $('price').value=amount(a)+(x.discount||0);$('method').value=x.method||'Unrecorded';
 }
 refreshManualStarts();$('bookingStart').value=editing?a.start_time.slice(0,5):time;
 quote();$('manualDialog').showModal();$('manualDialog').scrollTop=0;
}
qsa('.manual-launch').forEach(btn=>btn.addEventListener('click',()=>launchManual(null,'new',$('workspaceGrid').dataset.view==='day'?adminSelectedDate:todayKey())));
$('bookingClient').onchange=()=>{
 if(editing)return;
 const k=$('bookingClient').value, matches=[...known.values()].filter(a=>a.client_name?.toLowerCase()===k.toLowerCase());
 const a=known.get(k)||(matches.length===1&&k?matches[0]:null);if(a)fillClient(a);
};
$('bookingPhone').onchange=()=>{
 if(editing)return;
 const a=clientGroups(appointments).get(clientKey({client_phone:$('bookingPhone').value}))?.[0];if(a)fillClient(a);
};
$('manualClose').onclick=()=>$('manualDialog').close();
$('manualDialog').oncancel=e=>{if(manualBusy)e.preventDefault()};
$('manualDate').onchange=()=>{$('bookingStart').value='';refreshManualStarts();quote()};
$('manualForm').oninput=()=>{$('manualStatus').textContent='';quote()};
$('manualForm').onchange=quote;
$('manualForm').onsubmit=async e=>{
 e.preventDefault();if(manualBusy)return;
 const day=$('manualDate').value,start=$('bookingStart').value,duration=number('bookingDuration'),buffer=number('bookingBuffer'),status=$('manualStatus'),n=editing?1:number('repeat')||1;
 const total=number('price')-number('discount'),deposit=number('deposit'),paid=number('paid'),due=number('due');
 if(total<0||deposit+paid>total||due>total){status.textContent='Check discount, deposit and payments against the price.';return}
 const rows=[],end=timeToMinutes(start)+duration;
 for(let i=0;i<n;i++){
 const date=isoDate(addDays(parseISODate(day),i*7));
 if(!manualStarts(date,duration,buffer,editing?.id).includes(start)){status.textContent='Closed, overlapping or unavailable on '+prettyDate(date)+'. Select another time.';return}
 const row={day:date,start_time:start,end_time:minutesToTime(end),blocked_until_time:minutesToTime(end+buffer),duration_minutes:duration,buffer_minutes:buffer,kind:'booking',service:$('bookingService').value+' · '+duration+' min · R'+total,client_name:$('bookingClient').value.trim(),client_phone:$('bookingPhone').value.trim(),client_notes:$('manualNotes').value.trim()};
 if(!editing)Object.assign(row,{source:'admin',public_note:'',client_type:'',status:'confirmed'});
 else if(row.service===editing.service||($('bookingService').value===editing.service.split(' · ')[0]&&duration===editing.duration_minutes&&total===amount(editing)))row.service=editing.service;
 rows.push(row);
 }
 manualBusy=true;$('manualClose').disabled=$('addBookingBtn').disabled=true;status.textContent='Saving…';
 let saved=false;
 try{
 let request;
 if(editing){
 request=db.from('appointments').update(rows[0]).eq('id',editing.id).eq('updated_at',editing.updated_at).select('id');
 }else request=db.from('appointments').insert(n>1?rows:rows[0]).select('id,day').order('day');
 const {data,error}=await request;
 if(error||!data?.length){status.textContent=error?.code==='23P01'?'Appointment overlaps another booking.':'Save failed or appointment changed. Refresh before retrying.';return}
 saved=true;
 const moved=editing&&(editing.day!==day||editing.start_time.slice(0,5)!==start);
 const extras=data.map(({id},i)=>({key:'pay:'+id,value:{discount:number('discount'),due,deposit:i?0:deposit,paid:i?0:paid,method:i?'Unrecorded':$('method').value,rescheduled:!!(moved||editing&&extra(editing).rescheduled)}}));
 const result=await db.from('jade_desk').upsert(extras);
 status.textContent=editing?'Appointment updated.':'Confirmed for '+prettyDate(day)+' at '+formatSlot(start)+'.';
 $('manualDialog').close();$('dashboardNotice').textContent=result.error?'Booking saved. Payment details failed to save. Reopen the booking to add them.':n>1?n+' visits saved.':status.textContent;
 if(result.error)alert($('dashboardNotice').textContent);await loadPublicData();
 }catch{status.textContent=saved?'Booking saved. Verify payment details before continuing.':'Connection interrupted. Check the calendar before retrying.';if(saved){$('manualDialog').close();$('dashboardNotice').textContent=status.textContent}}
 finally{manualBusy=false;$('manualClose').disabled=false;refreshManualStarts()}
};
$('addManualBlockBtn')?.addEventListener('click',async()=>{const start=$('manualBlockStart').value,end=$('manualBlockEnd').value,note=$('manualBlockNote').value.trim();if(!start||!end||timeToMinutes(end)<=timeToMinutes(start)){message('Choose a valid start and end time.',true);return;}if(rangeConflicts(adminSelectedDate,start,end)){message('That block overlaps an existing booking or block.',true);return;}const duration=timeToMinutes(end)-timeToMinutes(start);const {error}=await db.from('appointments').insert({day:adminSelectedDate,start_time:start,end_time:end,blocked_until_time:end,duration_minutes:duration,buffer_minutes:0,kind:'manual_block',status:'confirmed',service:'Manual block',client_name:'',client_phone:'',client_type:'',client_notes:'',public_note:note,source:'admin'});if(error){message('Could not add time block.',true);return;}await loadPublicData();await loadAppointments();renderBookingsPanels();renderAdminBookingOptions();message('Time range blocked.');});
$('bookingDuration')?.addEventListener('change',renderAdminBookingOptions);
$('bookingBuffer')?.addEventListener('change',renderAdminBookingOptions);
$('manualBlockStart')?.addEventListener('change',()=>{if(!$('manualBlockStart').value)return;$('manualBlockEnd').value=minutesToTime(timeToMinutes($('manualBlockStart').value)+30);});
async function confirmAppointment(a){const buffer=settings.defaultBufferMinutes,endM=timeToMinutes(String(a.end_time).slice(0,5)),blockedUntil=minutesToTime(endM+buffer),close=getDayCloseMinutes(a.day);if(endM>close){message('This client appointment would finish after closing time and cannot be confirmed.',true);return;}const start=String(a.start_time).slice(0,5);if(rangeConflicts(a.day,start,blockedUntil)){message('Cannot confirm: that time now overlaps a confirmed booking or block.',true);return;}const {error}=await db.from('appointments').update({status:'confirmed',buffer_minutes:buffer,blocked_until_time:blockedUntil}).eq('id',a.id);if(error){console.error(error);message('Could not confirm this request.',true);return;}await loadPublicData();await loadAppointments();renderBookingsPanels();message('Booking confirmed. The website availability changed immediately.');}
async function updateAppointmentStatus(id,status){const {error}=await db.from('appointments').update({status}).eq('id',id);if(error){message('Could not update appointment.',true);return;}await loadPublicData();await loadAppointments();renderBookingsPanels();message(`Appointment marked ${status}.`);}
$('dailyLocationChoice')?.addEventListener('change',()=>{ $('dailyLocationOtherWrap')?.classList.toggle('hidden',$('dailyLocationChoice').value!=='__other__'); });
$('saveDailyLocationBtn')?.addEventListener('click',async()=>{
  if(!db) return;
  const choice=$('dailyLocationChoice').value;
  const location=choice==='__other__'?$('dailyLocationOther').value.trim():choice;
  if(!location){const {error}=await db.from('daily_locations').delete().eq('day',adminSelectedDate);if(error){$('dailyLocationStatus').textContent='Could not clear location. Check database setup and admin access.';return;}delete dailyLocations[adminSelectedDate];$('dailyLocationStatus').textContent='Location cleared for '+prettyDate(adminSelectedDate)+'.';return;}
  if(location.length>160){$('dailyLocationStatus').textContent='Location must be 160 characters or fewer.';return;}
  const user=await currentUser();
  const {error}=await db.from('daily_locations').upsert({day:adminSelectedDate,location,updated_at:new Date().toISOString(),updated_by:null},{onConflict:'day'});
  if(error){console.error(error);$('dailyLocationStatus').textContent='Could not save. Run the updated Supabase SQL and confirm your admin account is authorised.';return;}
  dailyLocations[adminSelectedDate]=location;$('dailyLocationStatus').textContent='Saved for '+prettyDate(adminSelectedDate)+': '+location+'. All appointments on this date will use this location.';renderPublic();
});
$('saveSettingsBtn')?.addEventListener('click',async()=>{const payload={default_buffer_minutes:Number($('settingBuffer').value),min_notice_minutes:Number($('settingNotice').value),max_advance_days:Number($('settingAdvance').value)};const {error}=await db.from('schedule_settings').update(payload).eq('id',1);if(error){message('Could not save booking rules.',true);return;}settings={defaultBufferMinutes:payload.default_buffer_minutes,minNoticeMinutes:payload.min_notice_minutes,maxAdvanceDays:payload.max_advance_days};renderSettings();message('Booking rules saved and published to the website.');});
$('undoDayBtn')?.addEventListener('click',async()=>{const {data,error}=await db.rpc('undo_last_schedule_day_change',{p_day:adminSelectedDate});if(error){message('Could not undo the last day change.',true);return;}await loadPublicData();await loadHistory();await loadAdminDraft();renderAdmin();renderHistory();message(data||'Previous state restored.');});
function updateStickerPicker() {
  const selected=$('daySticker')?.value||'';
  qsa('.sticker-choice').forEach(btn=>btn.classList.toggle('active',(btn.dataset.sticker||'')===selected));
}
qsa('.sticker-choice').forEach(btn=>btn.addEventListener('click',()=>{
  if(!$('daySticker')) return;
  $('daySticker').value=btn.dataset.sticker||'';
  adminDraft.note=noteForStorage($('dayNote')?.value||'', $('daySticker').value);
  updateStickerPicker();
}));
$('viewHistoryBtn').onclick=()=>activateAdminTab('history');
$('backToSettingsBtn').onclick=()=>activateAdminTab('settings');
function activateAdminTab(tabName,{scroll=true}={}){
  qsa('[data-admin-tab]').forEach(button=>{
    const active=button.dataset.adminTab===(['home','day','clients'].includes(tabName)?tabName:'more');
    button.classList.toggle('active',active);
    button.setAttribute('aria-selected',String(active));
    button.setAttribute('role','tab');
    button.tabIndex=0;
  });
  qsa('[data-admin-panel]').forEach(panel=>{
    const active=panel.dataset.adminPanel===tabName;
    panel.classList.toggle('hidden',!active);
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-hidden',String(!active));
  });
  if(tabName==='clients')renderClients();
  if(tabName==='day')drawCalendar();
  if(tabName==='history'){renderHistory();$('undoDayBtn').textContent='Undo last schedule change for '+prettyDate(adminSelectedDate);}
  if(tabName==='bookings') renderBookingsPanels();
  $('workspaceGrid').dataset.view=tabName;
  if(tabName==='settings')checkPush();
  if(scroll)document.querySelector('.admin-card')?.scrollTo({top:0});
}
qsa('[data-admin-tab]').forEach(btn=>btn.addEventListener('click',()=>activateAdminTab(btn.dataset.adminTab)));
qsa('[data-admin-tab]').forEach(btn=>{btn.setAttribute('role','tab');btn.setAttribute('aria-selected',String(btn.classList.contains('active')));});
$('prevMonth')?.addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()-1,1);renderPublic();});
$('nextMonth')?.addEventListener('click',()=>{viewDate=new Date(viewDate.getFullYear(),viewDate.getMonth()+1,1);renderPublic();});
$('todayBtn')?.addEventListener('click',()=>{const t=new Date();selectedDate=isoDate(t);viewDate=startOfMonth(t);renderPublic();});
$('adminPrevMonth')?.addEventListener('click',()=>{adminViewDate=new Date(adminViewDate.getFullYear(),adminViewDate.getMonth()-1,1);renderAdmin();});
$('adminNextMonth')?.addEventListener('click',()=>{adminViewDate=new Date(adminViewDate.getFullYear(),adminViewDate.getMonth()+1,1);renderAdmin();});
$('adminTodayBtn')?.addEventListener('click',async()=>{const t=new Date();adminSelectedDate=isoDate(t);adminViewDate=startOfMonth(t);await loadAdminDraft();renderAdmin();drawCalendar();});
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('noteDialog').open&&!$('manualDialog').open&&!$('sheet').open)qsa('.modal:not(.hidden)').forEach(m=>closeModal(m.id));});
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstallPrompt=e;$('installBtn')?.classList.remove('hidden');});
$('installBtn')?.addEventListener('click',async()=>{if(!deferredInstallPrompt)return;deferredInstallPrompt.prompt();await deferredInstallPrompt.userChoice;deferredInstallPrompt=null;$('installBtn').classList.add('hidden');});
window.addEventListener('appinstalled',()=>{deferredInstallPrompt=null;$('installBtn')?.classList.add('hidden');});
if('serviceWorker' in navigator) window.addEventListener('load',()=>navigator.serviceWorker.register('service-worker.js').catch(console.error));
async function init(){
  renderPublic();
  if(!configured()){$('setupBanner').classList.remove('hidden');setSync('Not configured',true);return;}
  try{
    db=window.supabase.createClient(window.SUPABASE_URL,window.SUPABASE_PUBLISHABLE_KEY);
    db.auth.onAuthStateChange(event=>{
      if(event==='SIGNED_OUT'){resetClients();if(reportReady)location.reload()}
      if(event==='PASSWORD_RECOVERY') showPasswordForm();
    });
    await loadPublicData();
    subscribeRealtime();
    updateAlertSettingsUI();
    const existingUser=await currentUser();
    const existingAdmin=existingUser && await isAuthorizedAdmin(existingUser);
    if(existingAdmin&&Date.now()-lastAction>(number('lock')||15)*60000&&!$('passwordBox').open){
      await db.auth.signOut({scope:'local'});openModal('loginModal');return;
    }
    if(existingAdmin){
      if(!pendingAlertOpenRequested && !$('passwordBox')?.open)await openAdmin();
    }
    if(pendingAlertOpenRequested){
      if(existingAdmin&&Date.now()-lastAction>(number('lock')||15)*60000&&!$('passwordBox').open){
      await db.auth.signOut({scope:'local'});openModal('loginModal');return;
    }
    if(existingAdmin){pendingAlertOpenRequested=false;await openAdmin();activateBookingsTab();}
      else openModal('loginModal');
    }
  }
  catch(e){console.error(e);$('setupBanner').classList.remove('hidden');setSync('Connection error',true);}
}
function showPasswordForm(){
 $('passwordForm').reset();$('passwordStatus').textContent='';
 if(!$('passwordBox').open)$('passwordBox').showModal();
}
$('forgot').onclick=async()=>{
 const output=$('loginError');
 if(!db){output.textContent='Connect Supabase before requesting a recovery email.';return;}
 $('forgot').disabled=true;
 output.textContent='Requesting recovery email…';
 try {
 const {error}=await db.auth.resetPasswordForEmail('infocampbellweb@gmail.com',{redirectTo:new URL('./',location.href).href});
 output.textContent=error?error.message:'Check infocampbellweb@gmail.com for your recovery link.';
 } catch {output.textContent='Could not reach the email service. Check your connection and try again.'}
 finally {$('forgot').disabled=false}
};
$('changePassword').onclick=showPasswordForm;
$('closePassword').onclick=()=>$('passwordBox').close();
$('passwordForm').onsubmit=async e=>{
 e.preventDefault();
 const password=$('newPassword').value,out=$('passwordStatus');
 if(password!==$('confirmPassword').value){out.textContent='Passwords do not match.';return}
 const {error}=await db.auth.updateUser({password});
 out.textContent=error?error.message:'Password changed. You can close this window.';
 if(!error)$('passwordForm').reset();
};
$("publicDuration").onchange=e=>{publicDuration=Number(e.target.value);renderPublic()};

let selectedClient=null, noteTarget=null;
function phoneDigits(value){
  return String(value||'').replace(/\D/g,'').replace(/^00/,'').replace(/^270?(?=\d{9}$)/,'0');
}
function clientKey(a){
  const digits=phoneDigits(a.client_phone);
  return digits.length>=9?'tel:'+digits:'visit:'+a.id;
}
function clientGroups(rows){
  const groups=new Map();
  for(const a of [...rows].reverse()){
    if(a.kind!=='booking')continue;
    const k=clientKey(a);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(a);
  }
  return groups;
}
function clientLabel(a){return [a.client_name,a.client_phone].filter(Boolean).join(' · ')||'Unnamed client'}
function visitLabel(a){return prettyDate(a.day)+' · '+formatSlot(a.start_time)+' · '+a.status}
function openClient(a){
  selectedClient=clientKey(a);
  $('clientFind').value='';
  activateAdminTab('clients');
  $('clientPanel').scrollIntoView({block:'start'});
}
function resetClients(){
  if($('manualDialog').open)$('manualDialog').close();
  $('manualForm').reset();
  selectedClient=noteTarget=null;
  if($('noteDialog').open)$('noteDialog').close();
  $('clientResults').innerHTML='';
  for(const id of ['clientFind','noteText','manualNotes'])$(id).value='';
  $('noteVisit').textContent='';
}
$('clientFind').oninput=()=>{selectedClient=null;renderClients()};
function renderClients(){
  const root=$('clientResults');
  root.innerHTML='';
  if(!reportReady){root.textContent='Booking history unavailable. Please reconnect and try again.';return}
  const groups=clientGroups(appointments);
  const query=$('clientFind').value.trim().toLowerCase(), digits=phoneDigits(query);
  if(!groups.has(selectedClient))selectedClient=null;
  if(!selectedClient){
    let count=0;
    for(const [key,rows] of groups){
      if(!rows.some(a=>clientLabel(a).toLowerCase().includes(query)||(digits&&phoneDigits(a.client_phone).includes(digits))))continue;
      const button=actionButton('',()=>{selectedClient=key;renderClients();$('clientPanel').scrollIntoView({block:'start'})});
      button.className='client-entry';
      button.innerHTML='<strong>'+escapeHtml(clientLabel(rows[0]))+'</strong><small>'+rows.length+' booking'+(rows.length===1?'':'s')+' · '+prettyDate(rows[0].day)+' · '+rows.filter(a=>a.client_notes).length+' with notes</small>';
      if(desk['vip:'+key])button.innerHTML='★ VIP '+button.innerHTML;
      root.appendChild(button);count++;
    }
    if(!count)root.textContent=query?'No matching clients.':'No bookings yet.';
    return;
  }
  root.appendChild(actionButton('← Back to clients',()=>{selectedClient=null;renderClients()}));
  profile(root,groups.get(selectedClient));
  for(const a of groups.get(selectedClient)){
    const card=document.createElement('article');
    card.innerHTML='<strong>'+escapeHtml(clientLabel(a))+'</strong><small>'+escapeHtml(visitLabel(a))+'</small><p>'+escapeHtml(a.service||'Appointment')+'</p><b>Client notes</b><p>'+escapeHtml(a.client_notes||'No notes yet.')+'</p>';
    card.appendChild(actionButton(a.client_notes?'Edit notes':'Add notes',()=>{
      noteTarget=a;
      $('noteVisit').textContent=clientLabel(a)+' · '+visitLabel(a);
      $('noteText').value=a.client_notes||'';
      $('noteStatus').textContent='';
      $('noteDialog').showModal();
    }));
    card.appendChild(actionButton('Book again',()=>launchManual(a,'repeat')));
    card.appendChild(actionButton('WhatsApp',()=>messages(a)));
    if(live(a))card.appendChild(button('Payment',()=>recordPayment(a)));
    card.appendChild(deleteControl(a));
    root.appendChild(card);
  }
}
$('cancelNote').onclick=()=>$('noteDialog').close();
$('noteDialog').onclose=()=>{noteTarget=null;$('noteText').value='';$('noteVisit').textContent=''};
$('saveClientNote').onclick=async()=>{
  const a=noteTarget, button=$('saveClientNote');
  if(!a||button.disabled)return;
  const value=$('noteText').value.trim();
  button.disabled=true;
  $('noteStatus').textContent='Saving…';
  try{
    const {data,error}=await db.from('appointments').update({client_notes:value})
      .eq('id',a.id).eq('client_notes',a.client_notes).select('id').maybeSingle();
    if(noteTarget!==a)return;
    if(error)throw error;
    if(!data){
      $('noteStatus').textContent='This booking changed. Copy your draft, cancel and reopen the notes.';
      await loadAppointments();renderBookingsPanels();return;
    }
    const row=appointments.find(item=>item.id===a.id);
    if(row)row.client_notes=value;
    $('noteDialog').close();
    renderBookingsPanels();
  }catch(err){$('noteStatus').textContent='Could not save notes. Check your connection and try again.'}
  finally{button.disabled=false}
};

function deleteControl(a){
  const b=actionButton('Delete booking',async()=>{
    if(b.disabled||a.kind!=='booking'||!a.id)return;
    if(!window.confirm('Delete this booking?\n\n'+clientLabel(a)+'\n'+visitLabel(a)+'\n\nThis removes the booking and its notes from the client list and totals, and releases its time. Activity history remains. This cannot be undone.'))return;
    b.disabled=true;
    const notice=$('dashboardNotice');
    let removed=false;
    try{
      let query=db.from('appointments').delete().eq('id',a.id).eq('kind','booking').eq('status',a.status);
      if(a.updated_at)query=query.eq('updated_at',a.updated_at);
      const {data,error}=await query.select('id').maybeSingle();
      if(error)throw error;
      if(!data){window.alert('Booking changed or already removed. Review the refreshed list.');await loadAppointments();renderBookingsPanels();return}
      removed=true;offerUndo(a);
      appointments=appointments.filter(row=>row.id!==a.id);
      if(currentAlertAppointmentId===a.id)dismissBookingAlert();
      renderBookingsPanels();
      notice.textContent='Booking deleted.';
      await loadPublicData();
      if(adminDraft)renderAdminBookingOptions();
      setTimeout(()=>{if(notice.textContent==='Booking deleted.')notice.textContent=''},5000);
    }catch{window.alert(removed?'Deleted. Reopen the app to refresh the calendar.':'Could not verify deletion. Refresh Bookings before trying again.')}
    finally{b.disabled=false}
  });
  b.className+=' delete-booking';
  return b;
}

const adminTabs=qsa('[data-admin-tab]');
adminTabs.forEach((btn,i)=>{
 const name=btn.dataset.adminTab;
 const panel=document.querySelector('[data-admin-panel="'+name+'"]');
 if(!panel)return;
 if(!panel.id)panel.id='panel-'+name;
 btn.setAttribute('aria-controls',panel.id);
 panel.setAttribute('aria-labelledby',btn.id);
 btn.onkeydown=e=>{
   const j={ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:adminTabs.length-1}[e.key];
   if(j===undefined)return;
   e.preventDefault();
   const next=adminTabs[(j+adminTabs.length)%adminTabs.length];
   next.click();next.focus();
 };
});

function pushAvailable(){
 return window.isSecureContext && 'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window;
}
async function deviceRPC(action,subscription){
 const {data,error}=await db.rpc('jade_device',{action,sub:subscription?.toJSON()||{}});
 if(error||!data)throw Error('Cannot reach notification settings. Sign in again and retry.');
 return data;
}
async function pushRegistration(){
 const reg=await navigator.serviceWorker.register('./service-worker.js');
 if(!reg.active)await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('App update still loading. Reopen and try again.')),12000))]);
 return navigator.serviceWorker.ready;
}
let pushSeq=0;
async function checkPush(action='status'){
 const seq=++pushSeq, out=$('pushState');
 const report=t=>{if(seq===pushSeq)out.textContent=t};
 try{
   if(action==='disable'){
     bookingAlertAudio?.pause();bookingAlertsEnabled=false;localStorage.setItem('jade_booking_alerts_enabled','false');dismissBookingAlert();updateAlertSettingsUI();
   }
   if(!pushAvailable()){report('Use HTTPS and a browser with Web Push. On iPhone, install to the Home Screen and open from there.');return}
   if(action==='enable'){
     bookingAlertsEnabled=true;localStorage.setItem('jade_booking_alerts_enabled','true');
     updateAlertSettingsUI();
     if(Notification.permission==='default')await Notification.requestPermission();
     updateAlertSettingsUI();
   }
   if(action!=='disable'&&Notification.permission!=='granted'){
     report(Notification.permission==='denied'?'Push blocked. Allow notifications in device and site settings, then enable again.':'Background push is off. Tap Enable Booking Alerts.');return;
   }
   report('Checking this device…');
   const reg=await pushRegistration();
   let sub=await reg.pushManager.getSubscription();
   if(action==='disable'){
     if(sub){
       try{await deviceRPC('disable',sub)}finally{await sub.unsubscribe()}
     }
     report('Alerts off on this device.');return;
   }
   const state=await deviceRPC('status',sub);
   if(!state.key)throw Error('The push service is not configured.');
   if(action==='enable'){
     const encoded=state.key.replace(/-/g,'+').replace(/_/g,'/');
     const key=Uint8Array.from(atob(encoded.padEnd(Math.ceil(encoded.length/4)*4,'=')),v=>v.charCodeAt(0));
     if(sub?.options?.applicationServerKey&&String(new Uint8Array(sub.options.applicationServerKey))!==String(key)){
       await sub.unsubscribe();sub=null;
     }
     if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
     if(!(await deviceRPC('enable',sub)).enabled)throw Error('Device registration failed. Try again.');
     report('Registered for background push. Tap Test background push to check delivery.');return;
   }
   if(!sub||!state.enabled){report('Background push is off. Tap Enable or refresh push.');return}
   if(action==='test'){
     const result=await deviceRPC('test',sub);
     report(result.queued?'Server test queued. Look for a system notification on this phone.':'Test not queued. Refresh push and retry.');return
   }
   report('This device is registered for background push.');
 }catch(e){report(e.name==='NotAllowedError'?'Allow notifications on this device, then retry.':e.message||'Unable to register push. Please try again.')}
}
async function enableBookingAlerts(){playBookingAlertSound();await checkPush('enable')}
$('pushTest').onclick=()=>checkPush('test');
$('pushOff').onclick=()=>checkPush('disable');
let desk={},versionDesk=0;
const todayKey=()=>isoDate(new Date()),extra=a=>desk['pay:'+a.id]||{},visits=()=>appointments.filter(a=>a.kind==='booking'),live=a=>['completed','confirmed'].includes(a.status);
const stamp=a=>new Date(a.day+'T'+a.start_time.slice(0,5)+':00+02:00').getTime();
const amount=a=>Number((a.service||'').match(/\bR\s*([\d ,\u00a0\u202f]+)(?:\.00)?\s*$/i)?.[1].replace(/\D/g,''))||0;
const sum=(rows,fn=amount)=>rows.reduce((n,r)=>n+fn(r),0),rand=n=>'R'+n.toLocaleString('en-ZA');
const balance=a=>amount(a)-(extra(a).paid||0)-(extra(a).deposit||0);
const state=a=>a.status==='cancelled'?(extra(a).noShow?'No-show':'Cancelled'):a.kind==='manual_block'?'Blocked':a.status==='confirmed'&&extra(a).rescheduled?'Rescheduled':a.status;
const button=actionButton,esc=escapeHtml;
async function loadDesk(){
 const seq=++versionDesk,items=[];
 for(;;){
 const {data,error}=await db.from('jade_desk').select('*').order('key').range(items.length,items.length+499);
 if(seq!==versionDesk)return;
 if(error){$('dashboardNotice').textContent='Unable to refresh private records.';return}
 items.push(...data);if(data.length<500)break;
 }
 desk=Object.fromEntries(items.map(x=>[x.key,x.value]));
}
async function put(key,value){
 const t=db.from('jade_desk');
 const {error}=await (value===null?t.delete().eq('key',key):t.upsert({key,value}));
 if(error){alert('Could not save. Check the connection.');return false}
 versionDesk++;if(value===null)delete desk[key];else desk[key]=value;renderBookingsPanels();return true;
}
function sheet(title){
 const w=$('sheetBody');w.innerHTML='<h3>'+esc(title)+'</h3>';$('sheet').showModal();return w;
}
function decorate(div,a,actions){
 const label=state(a),pill=div.querySelector('.status-pill');
 if(pill)pill.textContent=label;
 div.dataset.status=label.toLowerCase();
 if(!actions)return;
 if(a.kind==='booking'&&live(a)){
 const x=extra(a);
 if(x.method&&x.method!=='Unrecorded'||x.paid||x.deposit)div.querySelector('div')?.insertAdjacentHTML('beforeend','<small>'+esc(x.method||'')+' · '+rand(balance(a))+' outstanding</small>');
 }
 const row=document.createElement('div');row.className='appointment-actions';
 const add=(title,fn)=>row.appendChild(button(title,fn));
 if(a.kind==='booking'){
 const edit=()=>launchManual(a,'edit');
 if(a.status==='pending')add('Confirm',()=>confirmAppointment(a));
 if(a.client_phone)add('WhatsApp',()=>messages(a));
 if(['pending','confirmed'].includes(a.status)){
 div.onclick=e=>{if(!e.target.closest('button'))edit()};
 add('Edit',edit);add('Reschedule',()=>launchManual(a,'move'));
 if(a.status==='confirmed'){
 add('Complete',()=>updateAppointmentStatus(a.id,'completed'));
 add('No-show',async()=>{if(confirm('Record a missed visit and release this time?')&&await put('pay:'+a.id,{...extra(a),noShow:true}))await updateAppointmentStatus(a.id,'cancelled')});
 }
 add('Cancel',()=>{if(confirm('Cancel this appointment?'))updateAppointmentStatus(a.id,'cancelled')});
 }
 if(live(a))add('Payment',()=>recordPayment(a));add('Client & notes',()=>openClient(a));add('Book again',()=>launchManual(a,'repeat'));row.appendChild(deleteControl(a));
 }else if(a.status==='confirmed')add('Release block',()=>updateAppointmentStatus(a.id,'cancelled'));
 div.appendChild(row);
}
function messages(a){
 const phone=phoneDigits(a.client_phone).replace(/^0/,'27');
 if(!/^\d{9,15}$/.test(phone))return alert('Add a valid phone number first.');
 const w=sheet('Review in WhatsApp'),when=prettyDate(a.day)+' at '+formatSlot(a.start_time),service=a.service||'appointment',loc=dailyLocations[a.day],x=extra(a);
 const drafts={'Booking confirmation':'Your '+service+' is confirmed for '+when+'.','Appointment reminder':'A reminder about your '+service+' on '+when+'.','Deposit reminder':'Please remember the deposit for '+when+'. '+(x.due?'Remaining deposit '+rand(Math.max(0,x.due-x.deposit))+'.':''),'Reschedule':'Your new requested time is '+when+'. Please let me know if this suits you.','Cancellation':'Your appointment for '+when+' has been cancelled.','Thank you':'Thank you for visiting Jade Jinhua on '+prettyDate(a.day)+'. I hope to see you again soon.','Directions':'For your appointment on '+when+', '+(loc?'find us at '+loc+'. https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(loc):'I will share the location pin here.')};
 for(const [title,msg] of Object.entries(drafts)){
 const link=document.createElement('a');link.href='https://wa.me/'+phone+'?text='+encodeURIComponent('Hi '+(a.client_name||'there')+', '+msg);link.target='_blank';link.rel='noopener noreferrer';link.textContent=title;w.appendChild(link);
 }
}
function stats(rows){
 const done=rows.filter(a=>a.status==='completed'),counts={};
 for(const a of done){const name=(a.service||'Visit').split(' · ')[0];counts[name]=(counts[name]||0)+1}
 return [rand(sum(done)),done[0]?.day||'—',Object.keys(counts).sort((a,b)=>counts[b]-counts[a])[0]||'—',rows.filter(a=>state(a)==='Cancelled').length,rows.filter(a=>state(a)==='No-show').length];
}
function profile(root,rows){
 const a=rows[0],k='vip:'+clientKey(a),p=document.createElement('article'),[spent,last,fav,cancel,missed]=stats(rows);
 p.innerHTML='<strong>'+esc(clientLabel(a))+'</strong><p>Completed visits · '+spent+'<br>Last visit · '+last+'<br>Favourite · '+esc(fav)+'<br>'+cancel+' cancelled · '+missed+' missed</p>';
 p.append(button(desk[k]?'★ VIP · remove':'☆ Mark VIP',()=>put(k,!desk[k])),button('Book again',()=>launchManual(a,'repeat')));
 root.appendChild(p);
}
function offerUndo(a){
 const w=$('undo');w.innerHTML='';
 const b=button('Undo deletion · 30 seconds',async()=>{
 b.disabled=true;const {error}=await db.from('appointments').insert(a);
 if(error){alert('Restore failed. Check whether the time is still free.');b.disabled=false;return}
 w.innerHTML='';await loadPublicData();
 });
 w.appendChild(b);setTimeout(()=>{b.remove();if(!b.disabled&&!appointments.some(x=>x.id===a.id)&&desk['pay:'+a.id])put('pay:'+a.id,null)},30000);
}
$('waitForm').onsubmit=async e=>{
 e.preventDefault();if(await put('wait:'+Date.now(),{client_name:$('waitName').value,client_phone:$('waitPhone').value,pref:$('waitPref').value}))$('waitForm').reset();
};
function drawWait(){
 const w=$('waiting');w.innerHTML='';
 for(const [key,v] of Object.entries(desk))if(key.startsWith('wait:')){
 const p=document.createElement('article');p.innerHTML='<strong>'+esc(clientLabel(v))+'</strong><p>'+esc(v.pref)+'</p>';
 p.append(button('Book',()=>launchManual(v,'repeat',todayKey())),button('Remove',()=>{if(confirm('Remove from waiting list?'))put(key,null)}));w.appendChild(p);
 }
}
let view='month';
async function selectDate(key){
 adminSelectedDate=key;adminViewDate=startOfMonth(parseISODate(key));await loadAdminDraft();renderAdmin();drawCalendar();
}
function slots(id,date){
 const root=$(id);root.innerHTML='';
 const times=manualStarts(date,60,settings.defaultBufferMinutes).filter(t=>stamp({day:date,start_time:t})>Date.now());
 if(!times.length)root.textContent='No free hour';
 for(const t of times)root.appendChild(button(formatSlot(t),()=>launchManual(null,'new',date,t)));
}
function monday(key){const d=parseISODate(key);return addDays(d,-((d.getDay()+6)%7))}
function drawCalendar(){
 $('workspaceGrid').dataset.mode=view;slots('times',adminSelectedDate);
 const w=$('week');w.innerHTML='';
 const date=parseISODate(adminSelectedDate),step=view==='week'?7:1;
 if(view!=='month'){
 w.append(button('‹ Previous',()=>selectDate(isoDate(addDays(date,-step)))),button('Next ›',()=>selectDate(isoDate(addDays(date,step)))));
 if(view==='week')for(let i=0;i<7;i++){
 const day=addDays(monday(adminSelectedDate),i),k=isoDate(day),list=appointments.filter(a=>a.day===k&&a.status!=='cancelled');
 const b=button(day.toLocaleDateString('en-ZA',{weekday:'short',day:'numeric'})+' · '+(list.map(a=>formatSlot(a.start_time)).join(' / ')||'—'),()=>selectDate(k));b.classList.toggle('chosen',k===adminSelectedDate);w.appendChild(b);
 }
 }
}
qsa('#views button[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;drawCalendar()});
$('now').onclick=()=>selectDate(todayKey());
$('quickBlock').onclick=async()=>{view='day';activateAdminTab('day');await selectDate(todayKey());$('manualBlockStart').scrollIntoView({block:'center'});$('manualBlockStart').focus()};
qsa('[data-go]').forEach(b=>b.onclick=()=>activateAdminTab(b.dataset.go));
function countdown(a){
 const mins=Math.max(0,Math.ceil((stamp(a)-Date.now())/60000));
 return (mins>=1440?Math.floor(mins/1440)+'d ':'')+(mins>=60?Math.floor(mins%1440/60)+'h ':'')+mins%60+'m · '+formatSlot(a.start_time);
}
function overview(){
 const key=todayKey(),list=visits().filter(a=>live(a)&&a.day===key),next=visits().find(a=>a.status==='confirmed'&&stamp(a)>Date.now());
 const goal=(n,id)=>n+(number(id)?' / '+number(id):'');
 $('overview').innerHTML='<small>'+prettyDate(key)+'</small><h3>'+(next?'Next · '+esc(next.client_name||'Visit')+' in '+countdown(next):'No upcoming appointments')+'</h3><p>'+goal(list.length,'daily')+' today · '+rand(sum(list))+' expected<br>'+goal(visits().filter(a=>live(a)&&a.day.startsWith(key.slice(0,7))).length,'monthly')+' this month</p>';
}
function drawDesk(){
 overview();slots('free',todayKey());drawCalendar();drawWait();finance();
 const w=$('diary');w.innerHTML='';
 for(const a of appointments.filter(a=>a.day===todayKey()&&a.status!=='cancelled'))w.appendChild(appointmentCard(a));
 if(!w.children.length)w.textContent='No appointments today.';
 alertsTick();
}
function monthKey(){return chosenYear+'-'+pad(chosenMonth+1)}
function finance(){
 const key=todayKey(),start=monday(key),end=isoDate(addDays(start,7)),done=visits().filter(a=>a.status==='completed'),year=done.filter(a=>a.day.startsWith(chosenYear)),mon=visits().filter(a=>live(a)&&a.day.startsWith(monthKey())),recorded=mon.filter(a=>extra(a).method&&extra(a).method!=='Unrecorded'||extra(a).deposit||extra(a).paid);
 const totals={'Today':sum(done.filter(a=>a.day===key)),'This week':sum(done.filter(a=>a.day>=isoDate(start)&&a.day<end)),[monthKey()]:sum(mon.filter(a=>a.status==='completed')),[chosenYear]:sum(year),'Upcoming confirmed':sum(visits().filter(a=>a.status==='confirmed'&&stamp(a)>Date.now()))};
 const bars=reportMonths.map((m,i)=>sum(year.filter(a=>Number(a.day.slice(5,7))===i+1)));
 const payments={'Deposits paid':sum(mon,a=>extra(a).deposit||0),'Deposit due':sum(mon,a=>Math.max(0,(extra(a).due||0)-(extra(a).deposit||0))),'Balance on recorded payments':sum(recorded,balance)};
 for(const method of ['Cash','Card','EFT'])payments[method]=sum(recorded.filter(a=>extra(a).method===method),a=>extra(a).paid+extra(a).deposit);
 const list=o=>Object.entries(o).map(([k,v])=>'<p>'+esc(k)+' <b>'+rand(v)+'</b></p>').join('');
 $('finance').innerHTML='<h3>Completed service value</h3>'+list(totals)+'<h3>Payments · '+monthKey()+'</h3>'+list(payments)+'<small>'+ (mon.length-recorded.length)+' visits without payment records excluded from balances.</small><h3>Completed · '+chosenYear+'</h3>'+bars.map((v,i)=>'<div>'+reportMonths[i].slice(0,3)+' <progress max="'+Math.max(1,...bars)+'" value="'+v+'"></progress> '+rand(v)+'</div>').join('')+'<h3>Booking goals</h3>';
}
function csv(name,rows){
 const encode=v=>'"'+String(v??'').replace(/^[\s]*[=+@-]/,"'$&").replaceAll('"','""')+'"';
 const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(encode).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download='Jade-'+name+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function exportRows(month){
 csv(month||'Bookings',[['Day','Time','Client','Phone','Service','Status','Net price','Discount','Deposit requested','Deposit paid','Other paid','Method','Balance','Notes'],...visits().filter(a=>a.day.startsWith(month)).map(a=>{
 const x=extra(a);return [a.day,a.start_time,a.client_name,a.client_phone,a.service,state(a),amount(a),x.discount,x.due,x.deposit,x.paid,x.method,live(a)&&(x.method&&x.method!=='Unrecorded'||x.paid||x.deposit)?balance(a):'',a.client_notes]})]);
}
$('allCsv').onclick=()=>exportRows('');$('reportCsv').onclick=()=>exportRows(monthKey());
$('clientsCsv').onclick=()=>csv('Clients',[['Name','Phone','VIP','Completed value','Last visit','Favourite','Cancelled','Missed','Private visit notes'],...[...clientGroups(appointments)].map(([k,rows])=>[rows[0].client_name,rows[0].client_phone,desk['vip:'+k]?'Yes':'No',...stats(rows),rows.filter(a=>a.client_notes).map(a=>a.day+' '+a.client_notes).join('\n')])]);
function readLocal(key,fallback){try{return JSON.parse(localStorage.getItem('jade-v20-'+key)??'null')??fallback}catch{return fallback}}
function storeLocal(key,v){try{localStorage.setItem('jade-v20-'+key,JSON.stringify(v))}catch{}}
let logs=readLocal('log',[]),lastAction=readLocal('active',Date.now()),locking=false;
function alertsTick(){
 const now=Date.now(),key=todayKey();
 function log(id,msg,sound=true){
 if(logs.some(l=>l.id===id))return;
 logs.unshift({id,msg,at:now});if(sound){playBookingAlertSound();$('dashboardNotice').textContent=msg}
 }
 for(const a of visits()){
 const delta=(stamp(a)-now)/60000;
 if(a.status==='confirmed'&&number('lead')&&delta>0&&delta<=number('lead'))log(a.id+'-'+stamp(a),'Appointment at '+formatSlot(a.start_time)+' · '+prettyDate(a.day));
 if(a.status==='pending'){
 log('new'+a.id,'Booking request · '+prettyDate(a.day)+' at '+formatSlot(a.start_time),false);
 if($('late').checked&&now-Date.parse(a.created_at)>=1800000)log('late'+a.id,'Request waiting over 30 minutes · '+prettyDate(a.day));
 }
 }
 const h=new Date().getHours();
 if($('morning').checked&&h>=7&&h<12)log(key,'Today · '+visits().filter(a=>a.day===key&&live(a)).length+' visits');
 logs=logs.slice(0,300);storeLocal('log',logs);
 $('badge').textContent=$('unread').textContent=logs.filter(l=>!l.read).length||'';
 $('alertsLog').innerHTML=logs.map(l=>'<p>'+(l.read?'':'● ')+esc(l.msg)+'<br><small>'+new Date(l.at).toLocaleString('en-ZA')+'</small></p>').join('')||'No alerts yet.';
}
$('readAll').onclick=()=>{logs.forEach(l=>l.read=true);alertsTick()};
function appearance(){
 $('adminModal').classList.toggle('night',$('theme').value==='Dark');
 $('adminModal').classList.toggle('large',$('scale').value==='Large');
}
for(const k of ['theme','scale','lead','morning','late','lock','daily','monthly']){
 const el=$(k),prop=el.type==='checkbox'?'checked':'value';
 el[prop]=readLocal(k,el[prop]);el.onchange=()=>{storeLocal(k,el[prop]);appearance();overview();alertsTick()};
}
appearance();
function connection(){$('network').textContent=navigator.onLine===false?'Offline · reconnect before saving':''}
connection();window.addEventListener('offline',connection);window.addEventListener('online',async()=>{connection();if(db){await loadPublicData();if(adminDraft)renderAdminBookingOptions()}});
function touch(){lastAction=Date.now();storeLocal('active',lastAction)}
async function lockIfIdle(){
 if(locking||!db||!reportReady||Date.now()-lastAction<(number('lock')||15)*60000)return;
 locking=true;document.body.style.visibility='hidden';await db.auth.signOut({scope:'local'});location.reload();
}
for(const event of ['pointerdown','keydown','wheel','touchmove'])document.addEventListener(event,()=>{if(reportReady){lockIfIdle();if(!locking&&Date.now()-lastAction>1000)touch()}},{capture:true,passive:true});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)lockIfIdle()});
setInterval(async()=>{if(reportReady&&navigator.onLine!==false&&!$('adminModal').classList.contains('hidden')){await loadDesk();renderBookingsPanels()}},60000);
setInterval(()=>{lockIfIdle();if(reportReady&&!locking&&!$('adminModal').classList.contains('hidden')){overview();alertsTick();slots('free',todayKey())}},15000);
function recordPayment(a){
 const x=extra(a),w=sheet('Payments · '+rand(amount(a)));
 const form=document.createElement('form');
 form.innerHTML=['due','deposit','paid'].map((id,i)=>'<label>'+['Required deposit','Deposit paid','Other payments'][i]+' (R)<input type="number" required min="0" name="'+id+'" value="'+Number(x[id]||0)+'"></label>').join('')+'<label>Method<select name="method">'+['Cash','Card','EFT'].map(m=>'<option '+(m===x.method?'selected':'')+'>'+m+'</option>').join('')+'</select></label><button class="admin-primary">Save payment</button>';
 form.onsubmit=async e=>{
 e.preventDefault();const f=new FormData(form),due=+f.get('due'),paid=+f.get('paid'),deposit=+f.get('deposit');
 if(deposit+paid>amount(a)||due>amount(a))return alert('Please check amounts against the appointment price.');
 if(await put('pay:'+a.id,{...x,due,paid,deposit,method:f.get('method')}))$('sheet').close();
 };
 w.appendChild(form);
}

init();
