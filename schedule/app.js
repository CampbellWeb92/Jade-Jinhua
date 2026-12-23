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
  $('loginPassword').value=''; closeModal('loginModal');
  if(pendingAlertOpenRequested){pendingAlertOpenRequested=false;await openAdmin();activateBookingsTab();}
  else openAdmin();
});
$('logoutBtn')?.addEventListener('click',async()=>{resetClients();await db.auth.signOut();reportSequence++;reportReady=false;appointments=[];$('bookingReport').textContent='';closeModal('adminModal');});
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
  await Promise.all([loadAppointments(),loadHistory()]);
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
      await loadAppointments();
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
  activateAdminTab('day',{scroll:false});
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
function selectedDayAppointments() { return appointments.filter(a=>a.day===adminSelectedDate && a.status!=='cancelled').sort((a,b)=>String(a.start_time).localeCompare(String(b.start_time))); }
function appointmentCard(a, includeActions=true) {
  const div=document.createElement('article'); div.className=`appointment-card status-${a.status}`; div.dataset.appointmentId=String(a.id||'');
  const end=String(a.end_time).slice(0,5), blocked=String(a.blocked_until_time).slice(0,5), start=String(a.start_time).slice(0,5);
  div.innerHTML=`<div><strong>${a.kind==='manual_block'?'Manual block':escapeHtml(a.service||'Appointment')}</strong><span>${prettyDate(a.day)} · ${formatSlot(start)}–${formatSlot(end)}${blocked!==end?` · buffer until ${formatSlot(blocked)}`:''}</span>${a.client_name||a.client_phone?`<small>${contactMarkup(a)}</small>`:''}${a.client_notes?`<small>${escapeHtml(a.client_notes)}</small>`:''}</div><span class="status-pill">${a.status}</span>`;
  if(includeActions){const row=document.createElement('div');row.className='appointment-actions';if(a.kind==='booking')row.appendChild(actionButton('Client history & notes',()=>openClient(a)));if(a.status==='pending'){row.append(actionButton('Confirm',()=>confirmAppointment(a)),actionButton('Cancel',()=>updateAppointmentStatus(a.id,'cancelled')));}else if(a.status==='confirmed'){row.append(actionButton('Complete',()=>updateAppointmentStatus(a.id,'completed')),actionButton('Cancel',()=>updateAppointmentStatus(a.id,'cancelled')));}if(a.kind==='booking')row.appendChild(deleteControl(a));div.appendChild(row);}return div;
}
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
    showBookingReport();$(id).focus({preventScroll:true});
  };
}

function renderBookingsPanels(){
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
  $('manualRate').textContent=manualServiceLabel(Number($('bookingDuration').value));
}
$('bookingDuration').addEventListener('change',refreshManualRate);
$('bookingService').addEventListener('change',refreshManualRate);
refreshManualRate();
function getDayCloseMinutes(key){const slots=allSlotsForDay(key);return slots.length?timeToMinutes(slots.at(-1)):0;}
function rangeConflicts(key,start,end){const sm=timeToMinutes(start),em=timeToMinutes(end);if(getDayData(key).wholeDay)return true;return (getDayData(key).blockedSlots||[]).some(t=>{const m=timeToMinutes(t);return m>=sm&&m<em;})||getBlocks(key).some(b=>sm<timeToMinutes(b.endTime)&&em>timeToMinutes(b.startTime));}
function manualStarts(day,duration,buffer){
  if(!day||getDayData(day).wholeDay)return [];
  const close=getDayCloseMinutes(day);
  return allSlotsForDay(day).filter(t=>{
    const end=timeToMinutes(t)+duration;
    return end<=close && end+buffer<1440 && !rangeConflicts(day,t,minutesToTime(end+buffer));
  });
}
function refreshManualStarts(){
  const day=$('manualDate').value, select=$('bookingStart'), prev=select.value;
  const times=manualStarts(day,Number($('bookingDuration').value),Number($('bookingBuffer').value));
  select.innerHTML='<option value="">Choose time</option>';
  for(const t of times)select.appendChild(new Option(formatSlot(t),t));
  select.value=times.includes(prev)?prev:'';
  $('manualHint').textContent=times.length?'Times use saved schedule hours.':!day?'Choose a date.':getDayData(day).wholeDay||!allSlotsForDay(day).length?'Closed or blocked. Choose another date or save custom hours in Schedule.':'No time fits this duration and buffer. Try another date or duration.';
  $('addBookingBtn').disabled=!times.length||manualBusy;
}
let manualBusy=false;
function launchManual(){
  if(manualBusy)return;
  $('manualForm').reset();
  $('manualDate').value=adminSelectedDate;
  const buffer=$('bookingBuffer'), value=String(settings.defaultBufferMinutes);
  if(![...buffer.options].some(o=>o.value===value))buffer.appendChild(new Option(value+' min',value));
  buffer.value=value;
  $('manualStatus').textContent='';
  refreshManualRate();refreshManualStarts();
  $('manualDialog').showModal();
  $('manualDialog').scrollTop=0;
}
qsa('.manual-launch').forEach(btn=>btn.addEventListener('click',launchManual));
$('manualClose').onclick=()=>$('manualDialog').close();
$('manualDialog').oncancel=e=>{if(manualBusy)e.preventDefault()};
$('manualDate').onchange=()=>{$('bookingStart').value='';refreshManualStarts()};
$('manualForm').oninput=()=>{$('manualStatus').textContent=''};
$('manualForm').onsubmit=async e=>{
  e.preventDefault();
  if(manualBusy)return;
  const day=$('manualDate').value,start=$('bookingStart').value,duration=Number($('bookingDuration').value),buffer=Number($('bookingBuffer').value);
  const status=$('manualStatus');
  if(!manualStarts(day,duration,buffer).includes(start)){refreshManualStarts();status.textContent='Please select an available time.';return}
  const end=timeToMinutes(start)+duration;
  const row={day,start_time:start,end_time:minutesToTime(end),blocked_until_time:minutesToTime(end+buffer),duration_minutes:duration,buffer_minutes:buffer,kind:'booking',status:'confirmed',service:manualServiceLabel(duration),client_name:$('bookingClient').value.trim(),client_phone:$('bookingPhone').value.trim(),client_type:'',client_notes:$('manualNotes').value.trim(),public_note:'',source:'admin'};
  manualBusy=true;
  $('manualClose').disabled=$('addBookingBtn').disabled=true;
  status.textContent='Saving…';
  let saved=false;
  try{
    const {error}=await db.from('appointments').insert(row);
    if(error){status.textContent=error.code==='23P01'?'That time is already booked. Choose another time.':'Could not save this booking. Check your connection and try again.';return}
    saved=true;clearMatch();
    $('bookingStart').value=$('bookingClient').value=$('bookingPhone').value=$('manualNotes').value='';
    status.textContent='Confirmed for '+prettyDate(day)+' at '+formatSlot(start)+'.';
    await loadPublicData();
    renderBookingsPanels();
  }catch(err){status.textContent=saved?'Booking saved. Reopen the app to refresh.':'Could not confirm the save. Check Bookings before retrying.'}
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
    const active=button.dataset.adminTab===tabName;
    button.classList.toggle('active',active);
    button.setAttribute('aria-selected',String(active));
    button.setAttribute('role','tab');
    button.tabIndex=active?0:-1;
  });
  qsa('[data-admin-panel]').forEach(panel=>{
    const active=panel.dataset.adminPanel===tabName;
    panel.classList.toggle('hidden',!active);
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-hidden',String(!active));
  });
  if(tabName==='clients')renderClients();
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
$('adminTodayBtn')?.addEventListener('click',async()=>{const t=new Date();adminSelectedDate=isoDate(t);adminViewDate=startOfMonth(t);await loadAdminDraft();renderAdmin();});
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('noteDialog').open&&!$('manualDialog').open)qsa('.modal:not(.hidden)').forEach(m=>closeModal(m.id));});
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
      if(event==='SIGNED_OUT')resetClients();
      if(event==='PASSWORD_RECOVERY') showPasswordForm();
    });
    await loadPublicData();
    subscribeRealtime();
    updateAlertSettingsUI();
    const existingUser=await currentUser();
    const existingAdmin=existingUser && await isAuthorizedAdmin(existingUser);
    if(existingAdmin){
      subscribeAdminRealtime();
      await loadAppointments();
      renderBookingsPanels();
    }
    if(pendingAlertOpenRequested){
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
function chatNumber(value){
  const raw=String(value||'').trim();
  if(!/^[+]?[\d\s().-]+$/.test(raw))return '';
  let digits=raw.replace(/\D/g,'').replace(/^00/,'');
  if(/^0\d{9}$/.test(digits))digits='27'+digits.slice(1);
  else if(/^[6-8]\d{8}$/.test(digits)&&!/^\+|^00/.test(raw))digits='27'+digits;
  digits=digits.replace(/^270(?=\d{9}$)/,'27');
  if(digits.startsWith('27')&&digits.length!==11)return '';
  return /^[1-9]\d{7,14}$/.test(digits)?digits:'';
}
function chatLink(value){
  const digits=chatNumber(value), label=escapeHtml(value||'');
  return digits?`<a class="client-chat" href="https://wa.me/${digits}" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp ${label}">${label} ↗</a>`:label;
}
function contactMarkup(a){
  return [escapeHtml(a.client_name||''),chatLink(a.client_phone)].filter(Boolean).join(' · ')||'Unnamed client';
}
const pastClients=$('pastClients'), clientInput=$('bookingClient'), phoneInput=$('bookingPhone');
let filledPhone=false;
function hideMatches(){
  pastClients.hidden=true;
  pastClients.replaceChildren();
}
function clearMatch(){
  filledPhone=false;
  hideMatches();
}
function suggestClients(){
  hideMatches();
  const query=clientInput.value.trim().toLowerCase();
  if(!reportReady||!query||!$('manualDialog').open)return;
  const seen=new Set();
  for(let i=appointments.length-1;i>=0;i--){
    const a=appointments[i], name=(a.client_name||'').trim(), number=chatNumber(a.client_phone);
    if(a.kind!=='booking'||!number||!name.toLowerCase().includes(query))continue;
    const key=name.toLowerCase()+'|'+number;
    if(seen.has(key))continue;
    seen.add(key);
    const option=actionButton(clientLabel(a),()=>{
      clientInput.value=name;
      phoneInput.value=a.client_phone.trim();
      filledPhone=true;
      hideMatches();
      phoneInput.focus();
    });
    option.className='contact-option';
    pastClients.append(option);
    if(seen.size===10)break;
  }
  pastClients.hidden=!seen.size;
}
clientInput.addEventListener('input',()=>{
  if(filledPhone)phoneInput.value='';
  filledPhone=false;
  suggestClients();
});
phoneInput.addEventListener('input',clearMatch);
$('manualForm').addEventListener('reset',clearMatch);
$('manualDialog').addEventListener('close',clearMatch);
$('manualForm').addEventListener('keydown',e=>{
  if(pastClients.hidden)return;
  if(e.key==='Escape'){e.preventDefault();hideMatches();clientInput.focus();return}
  if(e.target!==clientInput&&!pastClients.contains(e.target))return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault();
    const next=e.target===clientInput?pastClients.firstElementChild:
      e.key==='ArrowDown'?e.target.nextElementSibling:e.target.previousElementSibling;
    (next||clientInput).focus();
  }
});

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
      const entry=document.createElement('div');entry.className='client-entry';
      button.innerHTML='<strong>'+escapeHtml(rows[0].client_name||'Client history')+'</strong><small>'+rows.length+' booking'+(rows.length===1?'':'s')+' · '+prettyDate(rows[0].day)+' · '+rows.filter(a=>a.client_notes).length+' with notes</small>';
      entry.append(button);
      entry.insertAdjacentHTML('beforeend',chatLink(rows[0].client_phone));
      root.append(entry);count++;
    }
    if(!count)root.textContent=query?'No matching clients.':'No bookings yet.';
    return;
  }
  root.appendChild(actionButton('← Back to clients',()=>{selectedClient=null;renderClients()}));
  for(const a of groups.get(selectedClient)){
    const card=document.createElement('article');
    card.innerHTML='<strong>'+contactMarkup(a)+'</strong><small>'+escapeHtml(visitLabel(a))+'</small><p>'+escapeHtml(a.service||'Appointment')+'</p><b>Client notes</b><p>'+escapeHtml(a.client_notes||'No notes yet.')+'</p>';
    card.appendChild(actionButton(a.client_notes?'Edit notes':'Add notes',()=>{
      noteTarget=a;
      $('noteVisit').innerHTML=contactMarkup(a)+' · '+escapeHtml(visitLabel(a));
      $('noteText').value=a.client_notes||'';
      $('noteStatus').textContent='';
      $('noteDialog').showModal();
    }));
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
      removed=true;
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
init();
