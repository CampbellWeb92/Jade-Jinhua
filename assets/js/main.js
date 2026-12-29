(() => {
  "use strict";
  const WHATSAPP_NUMBER = "27604761188";
  const AGE_GATE_KEY = "jadeJinhuaAgeVerifiedSessionV4";
  const byId = (id) => document.getElementById(id);

  // The age dialog uses the same background photo as the hero.
  const preventPhotoSave = (event) => {
    if (event.target.closest("a, button, input, textarea, select, .gate-logo")) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(event.target, true)) return;
    event.preventDefault();
  };
  document.querySelectorAll(".hero, .service-card, #ageGateModal .modal-box").forEach((area) => {
    area.addEventListener("contextmenu", preventPhotoSave);
    area.addEventListener("dragstart", preventPhotoSave);
  });

  // Age gate
  const ageGate = byId("ageGateModal");
  const enterButton = byId("ageGateEnter");
  const exitButton = byId("ageGateExit");
  let previouslyFocusedElement = null;
  const getFocusableElements = () => {
    if (!ageGate) return [];
    return [...ageGate.querySelectorAll(
      'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )].filter((element) =>
      !element.hasAttribute("disabled") &&
      !element.hidden &&
      element.getClientRects().length > 0
    );
  };
  const openAgeGate = () => {
    if (!ageGate) return;
    previouslyFocusedElement = document.activeElement;
    ageGate.hidden = false;
    ageGate.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
    window.requestAnimationFrame(() => {
      ageGate.classList.add("is-active");
      enterButton?.focus();
    });
  };
  const closeAgeGate = () => {
    if (!ageGate) return;
    ageGate.classList.remove("is-active");
    ageGate.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
    window.setTimeout(() => {
      ageGate.hidden = true;
      previouslyFocusedElement?.focus?.();
    }, 250);
  };
  const hasVerifiedAge = () => {
    try {
      return window.sessionStorage.getItem(AGE_GATE_KEY) === "true";
    } catch {
      return false;
    }
  };
  if (hasVerifiedAge()) {
    if (ageGate) {
      ageGate.hidden = true;
      ageGate.setAttribute("aria-hidden", "true");
    }
  } else {
    openAgeGate();
  }
  enterButton?.addEventListener("click", () => {
    try {
      window.sessionStorage.setItem(AGE_GATE_KEY, "true");
    } catch {
      // The gate can still close when storage is unavailable.
    }
    closeAgeGate();
  });
  exitButton?.addEventListener("click", () => {
    try {
      window.sessionStorage.removeItem(AGE_GATE_KEY);
    } catch {
      // Ignore storage restrictions.
    }
    if (window.history.length > 1 && document.referrer) {
      window.history.back();
    } else {
      window.location.replace("about:blank");
    }
  });
  ageGate?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      enterButton?.focus();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = getFocusableElements();
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  // Shared page utilities
  document.querySelectorAll("[data-current-year]").forEach((element) => {
    element.textContent = String(new Date().getFullYear());
  });
  // Live Johannesburg business status. Public holidays are always confirmed manually.
  const businessStatus = byId("businessStatus");
  const statusText = byId("statusText");
  const statusDetail = byId("statusDetail");
  const getJohannesburgTime = () => {
    const formatter = new Intl.DateTimeFormat("en-ZA", {
      timeZone: "Africa/Johannesburg",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    });
    return Object.fromEntries(
      formatter.formatToParts(new Date()).map(({ type, value }) => [type, value])
    );
  };
  const updateBusinessStatus = () => {
    if (!businessStatus || !statusText || !statusDetail) return;
    try {
      if (typeof window.JADE_LIVE_BUSINESS_STATUS === "function") {
        const live = window.JADE_LIVE_BUSINESS_STATUS();
        if (live) {
          businessStatus.dataset.state = live.isOpen ? "open" : "closed";
          statusText.textContent = live.isOpen ? "Open now by appointment" : "Closed now";
          statusDetail.textContent = live.detail;
          return;
        }
      }
      const parts = getJohannesburgTime();
      const day = parts.weekday;
      const minutes = Number(parts.hour) * 60 + Number(parts.minute);
      let isOpen = false;
      let closingTime = "";
if (["Mon","Tue","Wed","Thu","Fri"].includes(day)) {
isOpen=minutes>=540 && minutes<1140;closingTime="19:00";
      }
      businessStatus.dataset.state = isOpen ? "open" : "closed";
      statusText.textContent = isOpen ? "Open now" : "Closed now";
      statusDetail.textContent = isOpen
        ? `Currently open until ${closingTime}. Strictly by appointment.`
        : "Currently unavailable.";
    } catch {
      businessStatus.dataset.state = "unknown";
      statusText.textContent = "Confirm availability";
      statusDetail.textContent = "Strictly by appointment. Please check availability on WhatsApp.";
    }
  }
  updateBusinessStatus();
  window.setInterval(updateBusinessStatus, 60000);
  // Booking form + live Supabase availability
  const bookingForm = document.querySelector("[data-whatsapp-form]");
  const nameInput = byId("name");
  const phoneInput = byId("phone");
  const clientType = byId("clientType");
  const serviceSelect = byId("service");
  const dateInput = byId("date");
  const dateDisplay = byId("dateDisplay");
  const timeInput = byId("time");
  const timeButtons = byId("timeButtons");
  const calendarDays = byId("calendarDays");
  const calendarMonthLabel = byId("calendarMonthLabel");
  const calendarSync = byId("calendarSync");
  const calendarPrev = byId("calendarPrev");
  const calendarNext = byId("calendarNext");
  const nextAvailableCard = byId("nextAvailableCard");
  const nextAvailableText = byId("nextAvailableText");
  const nextAvailableBtn = byId("nextAvailableBtn");
  const notesInput = byId("message");
  const basePriceOutput = byId("basePrice");
  const totalPriceOutput = byId("totalPrice");
  const clientTypeButtons = [...document.querySelectorAll("[data-client-type]")];
  const serviceChoiceButtons = [...document.querySelectorAll("[data-service-value]")];
  const selectedDateNotice = byId("selectedDateNotice");
  const selectedDateNoticeTitle = byId("selectedDateNoticeTitle");
  const selectedDateNoticeText = byId("selectedDateNoticeText");
  const summaryServiceTitle = byId("summaryServiceTitle");
  const summaryAppointment = byId("summaryAppointment");
  const termsAgreement = byId("termsAgreement");
  const bookingStepPanels = [...document.querySelectorAll("[data-booking-step]")];
  const bookingProgressItems = [...document.querySelectorAll("[data-progress-step]")];
  let currentBookingStep = 1;
  let maxReachedBookingStep = 1;
  const formatMoney = (amount) => {
    if (!Number.isFinite(amount)) return "—";
    return new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR", maximumFractionDigits: 0 })
      .format(amount).replace(/\u00a0/g, " ");
  };
  const localDateString = (date) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
  const parseLocalDate = (value) => { if (!value) return null; const [y,m,d]=value.split("-").map(Number); return new Date(y,m-1,d); };
  const formatDate = (value) => { const date=parseLocalDate(value); return date ? new Intl.DateTimeFormat("en-ZA",{weekday:"long",year:"numeric",month:"long",day:"numeric"}).format(date) : ""; };
  const pad2 = (v) => String(v).padStart(2,"0");
  const timeToMinutes = (value) => { const [h,m]=String(value).slice(0,5).split(":").map(Number); return h*60+m; };
  const minutesToTime = (total) => `${pad2(Math.floor(total/60))}:${pad2(total%60)}`;
  const addDays = (date, amount) => { const copy=new Date(date); copy.setDate(copy.getDate()+amount); return copy; };
  const startOfMonth = (date) => new Date(date.getFullYear(),date.getMonth(),1);
  const getSelectedService = () => {
    const option=serviceSelect?.selectedOptions?.[0];
    if (!option?.value) return null;
    return { value:option.value,title:option.dataset.title||option.textContent.trim(),duration:Number(option.dataset.duration)||60,price:Number(option.dataset.price)||0,label:option.textContent.trim() };
  };
  const setHelpMessage = (id,message,isError=false) => { const helper=byId(id); if(!helper)return; helper.textContent=message; helper.classList.toggle("field-error",isError); };
  const syncClientTypeButtons = () => clientTypeButtons.forEach(btn=>{ const selected=btn.dataset.clientType===clientType?.value; btn.classList.toggle("selected",selected); btn.setAttribute("aria-checked",String(selected)); });
  const syncServiceChoiceButtons = () => serviceChoiceButtons.forEach(btn=>{ const selected=btn.dataset.serviceValue===serviceSelect?.value; btn.classList.toggle("selected",selected); btn.setAttribute("aria-checked",String(selected)); });
  const updateProgress = () => bookingProgressItems.forEach(item=>{ const step=Number(item.dataset.progressStep); const reached=step<=maxReachedBookingStep; if(step===currentBookingStep)item.setAttribute("aria-current","step");else item.removeAttribute("aria-current"); item.dataset.state=step===currentBookingStep?"current":reached?"complete":"future"; item.setAttribute("aria-disabled",String(!reached)); item.tabIndex=reached?0:-1; item.setAttribute("role","button"); });
  const goToBookingStep = (step,scroll=true) => { currentBookingStep=Math.min(4,Math.max(1,Number(step)||1)); maxReachedBookingStep=Math.max(maxReachedBookingStep,currentBookingStep); bookingStepPanels.forEach(panel=>panel.hidden=Number(panel.dataset.bookingStep)!==currentBookingStep); updateProgress(); updatePriceSummary(); if(scroll) bookingForm?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"start"}); };
  const validateStepOne = () => {
    let valid=true;
    const name=nameInput?.value.trim()||"", phone=phoneInput?.value.trim()||"";
    if(!name){setHelpMessage("nameHelp","Please enter your name.",true);valid=false;}else setHelpMessage("nameHelp","Please use the name you would like me to recognise your booking by.");
    if(!phone){setHelpMessage("phoneHelp","Please enter your WhatsApp number.",true);valid=false;}else if(!/^(?:0|27)[6-8]\d{8}$/.test(phone.replace(/\D/g,""))){setHelpMessage("phoneHelp","Please enter a valid WhatsApp number.",true);valid=false;}else setHelpMessage("phoneHelp","Used only for your booking request and confirmation.");
    if(!clientType?.value){setHelpMessage("clientTypeHelp","Please choose New client or Returning client.",true);valid=false;}else setHelpMessage("clientTypeHelp","Client type selected.");
    return valid;
  };
  const validateStepTwo = () => { const valid=Boolean(getSelectedService()); setHelpMessage("serviceHelp",valid?"Service selected. You can continue to choose your appointment.":"Please choose one service to continue.",!valid); return valid; };
  const validateTerms = () => { const valid=Boolean(termsAgreement?.checked); setHelpMessage("termsHelp",valid?"Booking terms accepted.":"Please agree to the booking terms before sending your request.",!valid); return valid; };
  const updateReviewAppointment = () => { const service=getSelectedService(); if(summaryServiceTitle)summaryServiceTitle.textContent=service?`${service.title} · ${service.duration} min`:"Choose a service"; if(summaryAppointment)summaryAppointment.textContent=selectedDateKey&&timeInput?.value?`${formatDate(selectedDateKey)} at ${timeInput.value}`:"Choose a date and time"; };
  const setSelectedDateNotice = (key,message="",warning=false) => { if(!selectedDateNotice)return; const note=key?publicNoteForDay(key):""; const text=[message,note?`Client notice: ${note}`:""].filter(Boolean).join(" "); if(!text){selectedDateNotice.hidden=true;selectedDateNotice.classList.remove("is-warning");return;} selectedDateNotice.hidden=false;selectedDateNotice.classList.toggle("is-warning",warning); if(selectedDateNoticeTitle)selectedDateNoticeTitle.textContent=key?formatDate(key):"Availability notice"; if(selectedDateNoticeText)selectedDateNoticeText.textContent=text; };
  const setDateHelp = (input,message,isError=false) => {
    const helperId=input?.getAttribute("aria-describedby"),helper=helperId?byId(helperId):null;
    if (!helper) return; helper.textContent=message; helper.classList.toggle("field-error",isError);
  };
  const setTimeHelp = (message,isError=false) => { const h=byId("timeHelp"); if(!h)return; h.textContent=message;h.classList.toggle("field-error",isError); };
  let scheduleDb=null;
  let scheduleChannels=[];
  let scheduleReady=false;
  let liveSchedule={};
  let liveBlocks={};
  let holidayOverrides={};
  let dailyLocations={};
  let liveSettings={defaultBufferMinutes:15,minNoticeMinutes:120,maxAdvanceDays:60};
  let calendarViewDate=startOfMonth(new Date());
  let selectedDateKey="";
  let nextAvailableChoice=null;
  const easterSunday = (year) => {
    const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3);
    const h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451);
    const month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1;
    return new Date(year,month-1,day);
  };
  const southAfricanPublicHolidays = (year) => {
    const easter=easterSunday(year);
    const holidays=[
      {date:new Date(year,0,1),name:"New Year's Day"},{date:new Date(year,2,21),name:"Human Rights Day"},
      {date:addDays(easter,-2),name:"Good Friday"},{date:addDays(easter,1),name:"Family Day"},
      {date:new Date(year,3,27),name:"Freedom Day"},{date:new Date(year,4,1),name:"Workers' Day"},
      {date:new Date(year,5,16),name:"Youth Day"},{date:new Date(year,7,9),name:"National Women's Day"},
      {date:new Date(year,8,24),name:"Heritage Day"},{date:new Date(year,11,16),name:"Day of Reconciliation"},
      {date:new Date(year,11,25),name:"Christmas Day"},{date:new Date(year,11,26),name:"Day of Goodwill"}
    ];
    const expanded=[...holidays]; holidays.forEach(h=>{if(h.date.getDay()===0)expanded.push({date:addDays(h.date,1),name:`${h.name} (observed)`});}); return expanded;
  };
  const automaticHolidayFor = (key) => { const date=parseLocalDate(key); return date?southAfricanPublicHolidays(date.getFullYear()).find(h=>localDateString(h.date)===key)||null:null; };
  const holidayInfoFor = (key) => {
    const override=holidayOverrides[key],auto=automaticHolidayFor(key);
    if(override?.mode==="normal") return null;
    if(override?.mode==="closed") return {name:override.name||auto?.name||"Public holiday",closed:true,customSlots:[]};
    if(override?.mode==="holiday") return {name:override.name||auto?.name||"Public holiday",closed:false,customSlots:override.customSlots||[]};
    return auto?{name:auto.name,closed:false,customSlots:[]}:null;
  };
  const makeBusinessSlots = (startHour,endHour) => {
    const slots=[]; for(let hour=startHour;hour<=endHour;hour+=1){slots.push(`${pad2(hour)}:00`);if(hour<endHour){slots.push(`${pad2(hour)}:15`);slots.push(`${pad2(hour)}:30`);}} return slots;
  };
  const getScheduleDay = (key) => liveSchedule[key]||{wholeDay:false,blockedSlots:[],customSlots:[],publicNote:""};
  const getBlocks = (key) => liveBlocks[key]||[];
  const publicNoteForDay = (key) => [...new Set([getScheduleDay(key).publicNote,holidayOverrides[key]?.publicNote,...getBlocks(key).map(b=>b.publicNote)].map(v=>String(v||"").trim()).filter(Boolean))].join(" ");
  const baseAvailabilityForDay = (key) => {
    const date=parseLocalDate(key); if(!date)return{closed:true,holiday:false,holidayName:"",slots:[]};
    const dayData=getScheduleDay(key),holiday=holidayInfoFor(key); let closed=false,slots=[],holidayName="";
holidayName=holiday?.name||"";
 if(dayData.customSlots?.length) slots=[...dayData.customSlots].sort();
 else if(holiday?.closed||[0,6].includes(date.getDay())) closed=true;
 else slots=holiday?.customSlots?.length?holiday.customSlots:makeBusinessSlots(9,19);
    return {closed,holiday:!!holiday,holidayName,slots};
  };
  const johannesburgParts = () => Object.fromEntries(new Intl.DateTimeFormat("en-ZA",{timeZone:"Africa/Johannesburg",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date()).map(({type,value})=>[type,value]));
  const pseudoJohannesburgNow = () => { const p=johannesburgParts();return new Date(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute)); };
  const bookingWindowAllows = (key,time) => {
    const [y,m,d]=key.split("-").map(Number),[h,min]=time.split(":").map(Number);const candidate=new Date(y,m-1,d,h,min),now=pseudoJohannesburgNow();
    const deltaMinutes=(candidate-now)/60000;if(deltaMinutes<liveSettings.minNoticeMinutes)return false;
    const latest=addDays(new Date(now.getFullYear(),now.getMonth(),now.getDate()),liveSettings.maxAdvanceDays);return candidate<=new Date(latest.getFullYear(),latest.getMonth(),latest.getDate(),23,59);
  };
  const rangeOverlapsBlocks = (key,start,end) => {
    const s=timeToMinutes(start),e=timeToMinutes(end),day=getScheduleDay(key);if(day.wholeDay)return true;
    if((day.blockedSlots||[]).some(t=>{const m=timeToMinutes(t);return m>=s&&m<e;}))return true;
    return getBlocks(key).some(b=>s<timeToMinutes(b.endTime)&&e>timeToMinutes(b.startTime));
  };
  const eligibleStartSlots = (key,service) => {
    const base=baseAvailabilityForDay(key),day=getScheduleDay(key);if(base.closed||day.wholeDay||!service||!base.slots.length)return[];
    // A client may only start when the selected service itself finishes by closing time.
    // The private buffer still protects the period after the appointment from another booking,
    // but it does not make a valid client appointment end earlier than necessary.
    const close=timeToMinutes(base.slots.at(-1)),required=service.duration;
    return base.slots.filter(start=>timeToMinutes(start)+required<=close && bookingWindowAllows(key,start));
  };
  const availableStartSlots = (key,service) => eligibleStartSlots(key,service).filter(start=>{
    const protectedEnd=minutesToTime(timeToMinutes(start)+service.duration+liveSettings.defaultBufferMinutes);
    return !rangeOverlapsBlocks(key,start,protectedEnd);
  });
  const todayKey = () => { const p=johannesburgParts();return `${p.year}-${p.month}-${p.day}`; };
  const lastBookableKey = () => localDateString(addDays(parseLocalDate(todayKey()),liveSettings.maxAdvanceDays));
  const statusForDay = (key) => {
    const base=baseAvailabilityForDay(key),date=parseLocalDate(key),today=parseLocalDate(todayKey());
    if(date<today)return"past";if(key>lastBookableKey())return"future";if(base.closed)return"closed";if(getScheduleDay(key).wholeDay)return"blocked";
    const service=getSelectedService();if(service){const eligible=eligibleStartSlots(key,service),available=availableStartSlots(key,service);if(!available.length)return"blocked";if(available.length<eligible.length)return"partial";return base.holiday?"holiday":"available";}
    const slots=base.slots,blocked=slots.filter(t=>rangeOverlapsBlocks(key,t,minutesToTime(timeToMinutes(t)+1))).length;if(slots.length&&blocked===slots.length)return"blocked";if(blocked)return"partial";return base.holiday?"holiday":"available";
  };
  const setCalendarSync = (message,state="live") => { if(calendarSync){calendarSync.textContent=message;calendarSync.dataset.state=state;} };
  const monthDates = (monthDate) => {const first=startOfMonth(monthDate),start=new Date(first);start.setDate(first.getDate()-((first.getDay()+6)%7));return Array.from({length:42},(_,i)=>{const d=new Date(start);d.setDate(start.getDate()+i);return d;});};
  const showUnavailableDateNotice = (key) => {
    const base=baseAvailabilityForDay(key),status=statusForDay(key);
    let reason=status==="closed"?"Closed on this date.":status==="future"?`Bookings are available up to ${liveSettings.maxAdvanceDays} days ahead.`:"No appointment start times are available for the selected service.";
    if(base.holidayName)reason=`${base.holidayName}. ${reason}`;
    setDateHelp(dateDisplay,`${formatDate(key)} — ${reason}`,true);setSelectedDateNotice(key,reason,true);
  };
  const selectBookingDate = (key) => {
    if(!["available","holiday","partial"].includes(statusForDay(key))){showUnavailableDateNotice(key);return false;}
    selectedDateKey=key;if(dateInput)dateInput.value=key;if(dateDisplay){dateDisplay.value=formatDate(key);dateDisplay.removeAttribute("aria-invalid");}
    setDateHelp(dateDisplay,`${formatDate(key)} selected.`);setSelectedDateNotice(key,baseAvailabilityForDay(key).holidayName?baseAvailabilityForDay(key).holidayName:"");renderBookingCalendar();renderTimeButtons(key);updateReviewAppointment();return true;
  };
  const renderBookingCalendar = () => {
    if(!calendarDays||!calendarMonthLabel)return;
    const locationNotice=byId("dailyLocationNotice"); if(locationNotice){const loc=selectedDateKey?dailyLocations[selectedDateKey]:"";locationNotice.hidden=!loc;locationNotice.innerHTML=loc?"<strong>Appointment location</strong><span></span>":"";if(loc)locationNotice.querySelector("span").textContent=loc;}
    calendarMonthLabel.textContent=new Intl.DateTimeFormat("en-ZA",{month:"long",year:"numeric"}).format(calendarViewDate);calendarDays.innerHTML="";
    const cm=calendarViewDate.getMonth(),cy=calendarViewDate.getFullYear(),today=todayKey();
    monthDates(calendarViewDate).forEach(date=>{
      const key=localDateString(date),status=statusForDay(key),base=baseAvailabilityForDay(key),outside=date.getMonth()!==cm||date.getFullYear()!==cy;
      const selectable=["available","holiday","partial"].includes(status),note=publicNoteForDay(key),btn=document.createElement("button");btn.type="button";btn.className=`calendar-day ${status}${outside?" outside":""}${key===selectedDateKey?" selected":""}${key===today?" today":""}${note?" has-note":""}`;btn.dataset.date=key;btn.setAttribute("role","gridcell");
      if(outside||status==="past"){btn.disabled=true;}else if(!selectable){btn.setAttribute("aria-disabled","true");}
      const statusLabel=selectable?(status==="partial"?"Limited availability":"Available"):(status==="closed"?"Closed":status==="future"?"Outside booking window":"Unavailable");
      btn.setAttribute("aria-label",`${formatDate(key)}: ${statusLabel}${base.holidayName?`, ${base.holidayName}`:""}${note?`, Client notice: ${note}`:""}`);
      btn.title=`${statusLabel}${base.holidayName?` — ${base.holidayName}`:""}${note?` — ${note}`:""}`;
      btn.innerHTML=`<span class="calendar-day-number">${date.getDate()}</span><span class="calendar-day-status" aria-hidden="true"></span>${note?'<span class="calendar-day-note-badge" aria-hidden="true">!</span>':""}`;
      if(!btn.disabled)btn.addEventListener("click",()=>selectable?selectBookingDate(key):showUnavailableDateNotice(key));calendarDays.appendChild(btn);
    });
    if(calendarPrev)calendarPrev.disabled=calendarViewDate<=startOfMonth(parseLocalDate(today));
  };
  const renderTimeButtons = (key,preferred="") => {
    if(!timeButtons||!timeInput)return;timeButtons.innerHTML="";timeInput.value="";const service=getSelectedService();if(!key||!service){timeButtons.innerHTML='<p class="time-placeholder">Choose a service and available date first.</p>';return;}
    const available=availableStartSlots(key,service);if(!available.length){timeButtons.innerHTML='<p class="time-placeholder">No available times for this service on this date.</p>';setTimeHelp("Please choose another date.",true);return;}
    setTimeHelp(`Only times where your selected ${service.duration}-minute appointment finishes by closing time are shown.`);
    available.forEach(t=>{const b=document.createElement("button");b.type="button";b.className="time-choice";b.setAttribute("role","radio");b.setAttribute("aria-checked","false");b.dataset.time=t;b.textContent=t;b.addEventListener("click",()=>{timeButtons.querySelectorAll(".time-choice").forEach(x=>{x.classList.remove("selected");x.setAttribute("aria-checked","false");});b.classList.add("selected");b.setAttribute("aria-checked","true");timeInput.value=t;setTimeHelp(`${t} selected.`);updateReviewAppointment();});timeButtons.appendChild(b);if(t===preferred)b.click();});
  };
  const validateDateAndTime = () => {
    const service=getSelectedService();if(!service){serviceSelect?.focus();return false;}if(!selectedDateKey||!["available","holiday","partial"].includes(statusForDay(selectedDateKey))){dateDisplay?.setAttribute("aria-invalid","true");setDateHelp(dateDisplay,"Please choose an available date.",true);return false;}if(!timeInput?.value||!availableStartSlots(selectedDateKey,service).includes(timeInput.value)){setTimeHelp("Please choose one of the available appointment times.",true);timeButtons?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"center"});return false;}return true;
  };
  const findNextAvailable = () => {
    const service=getSelectedService();nextAvailableChoice=null;if(!service){if(nextAvailableCard)nextAvailableCard.hidden=true;return;}
    const start=parseLocalDate(todayKey());for(let i=0;i<=liveSettings.maxAdvanceDays;i+=1){const key=localDateString(addDays(start,i)),times=availableStartSlots(key,service);if(times.length){nextAvailableChoice={day:key,time:times[0]};break;}}
    if(nextAvailableCard)nextAvailableCard.hidden=false;if(nextAvailableText)nextAvailableText.textContent=nextAvailableChoice?`${formatDate(nextAvailableChoice.day)} at ${nextAvailableChoice.time}`:"No appointment currently available in the booking window";if(nextAvailableBtn)nextAvailableBtn.disabled=!nextAvailableChoice;
  };
  nextAvailableBtn?.addEventListener("click",()=>{if(!nextAvailableChoice)return;calendarViewDate=startOfMonth(parseLocalDate(nextAvailableChoice.day));selectBookingDate(nextAvailableChoice.day);renderTimeButtons(nextAvailableChoice.day,nextAvailableChoice.time);document.querySelector(".booking-date-field")?.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth",block:"start"});});
  const applyScheduleRows = (rows) => {liveSchedule={};(rows||[]).forEach(r=>{liveSchedule[r.day]={wholeDay:Boolean(r.whole_day),blockedSlots:Array.isArray(r.blocked_slots)?r.blocked_slots:[],customSlots:Array.isArray(r.custom_slots)?r.custom_slots:[],publicNote:String(r.public_note??r.private_note??"").trim()};});};
  const applyBlockRows = (rows) => {liveBlocks={};(rows||[]).forEach(r=>{(liveBlocks[r.day] ||= []).push({id:r.appointment_id,startTime:String(r.start_time).slice(0,5),endTime:String(r.end_time).slice(0,5),kind:r.kind,publicNote:r.public_note||""});});};
  const applyHolidayRows = (rows) => {holidayOverrides={};(rows||[]).forEach(r=>holidayOverrides[r.day]={name:r.name||"",mode:r.mode,customSlots:r.custom_slots||[],publicNote:r.public_note||""});};
  window.JADE_LIVE_BUSINESS_STATUS = () => {
    if (!scheduleReady) return null;
    const p=johannesburgParts(),key=`${p.year}-${p.month}-${p.day}`,nowMinutes=Number(p.hour)*60+Number(p.minute),base=baseAvailabilityForDay(key),day=getScheduleDay(key);
    if(base.closed||day.wholeDay||!base.slots.length) return {isOpen:false,detail:publicNoteForDay(key)||"Currently unavailable. Strictly by appointment."};
    const open=timeToMinutes(base.slots[0]),close=timeToMinutes(base.slots.at(-1)),isOpen=nowMinutes>=open&&nowMinutes<close;
    return {isOpen,detail:isOpen?`Appointment hours today are ${base.slots[0]}–${base.slots.at(-1)}. Please book in advance.`:(publicNoteForDay(key)||`Appointment hours today are ${base.slots[0]}–${base.slots.at(-1)}.`)};
  };
  const loadLiveSchedule = async () => {
    // Preserve the client's selected time while we do the final live refresh.
    // If that slot is still available after syncing, renderTimeButtons() re-selects it.
    // If another booking has taken it, it stays cleared and validation asks for a new time.
    const previouslySelectedTime=timeInput?.value||"";
    if(!scheduleDb)return false;setCalendarSync("Updating availability…","loading");
    let [days,blocks,holidays,settingsRes]=await Promise.all([
      scheduleDb.from("public_schedule_days").select("day,whole_day,blocked_slots,custom_slots,public_note"),
      scheduleDb.from("public_schedule_blocks").select("appointment_id,day,start_time,end_time,kind,public_note"),
      scheduleDb.from("holiday_overrides").select("day,name,mode,custom_slots,public_note"),
      scheduleDb.from("schedule_settings").select("default_buffer_minutes,min_notice_minutes,max_advance_days").eq("id",1).maybeSingle()
    ]);
    if(days.error){
      const legacy=await scheduleDb.from("schedule_days").select("day,whole_day,blocked_slots,custom_slots,private_note");
      if(legacy.error){console.error("Schedule sync error:",days.error,legacy.error);scheduleReady=false;setCalendarSync("Availability temporarily unavailable — please confirm on WhatsApp","error");renderBookingCalendar();return false;}
      days={data:legacy.data,error:null};blocks={data:[],error:null};holidays={data:[],error:null};settingsRes={data:null,error:null};
      setCalendarSync("Availability connected","live");
    }
    const locationRes=await scheduleDb.from("daily_locations").select("day,location");
    if(!locationRes.error){dailyLocations={};(locationRes.data||[]).forEach(row=>dailyLocations[row.day]=row.location);}
    applyScheduleRows(days.data);applyBlockRows(blocks.data||[]);applyHolidayRows(holidays.data||[]);if(settingsRes.data)liveSettings={defaultBufferMinutes:settingsRes.data.default_buffer_minutes,minNoticeMinutes:settingsRes.data.min_notice_minutes,maxAdvanceDays:settingsRes.data.max_advance_days};scheduleReady=true;if(!calendarSync?.dataset.state?.includes("error"))setCalendarSync("Availability up to date","live");
    if(selectedDateKey&&!["available","holiday","partial"].includes(statusForDay(selectedDateKey))){selectedDateKey="";if(dateInput)dateInput.value="";if(dateDisplay)dateDisplay.value="";if(timeInput)timeInput.value="";}
    renderBookingCalendar();renderTimeButtons(selectedDateKey,previouslySelectedTime);findNextAvailable();updateBusinessStatus();return true;
  };
  const connectLiveSchedule = () => {
    const url=window.SCHEDULE_SUPABASE_URL,key=window.SCHEDULE_SUPABASE_PUBLISHABLE_KEY;if(!window.supabase?.createClient||!url||!key){setCalendarSync("Availability temporarily unavailable — please confirm on WhatsApp","error");renderBookingCalendar();return;}
    scheduleDb=window.supabase.createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});loadLiveSchedule();
    ["public_schedule_days","public_schedule_blocks","holiday_overrides","schedule_settings","daily_locations"].forEach(table=>{const ch=scheduleDb.channel(`website-${table}`).on("postgres_changes",{event:"*",schema:"public",table},()=>loadLiveSchedule()).subscribe();scheduleChannels.push(ch);});
  };
  calendarPrev?.addEventListener("click",()=>{calendarViewDate=new Date(calendarViewDate.getFullYear(),calendarViewDate.getMonth()-1,1);renderBookingCalendar();});
  calendarNext?.addEventListener("click",()=>{calendarViewDate=new Date(calendarViewDate.getFullYear(),calendarViewDate.getMonth()+1,1);renderBookingCalendar();});
 const getPriceBreakdown=()=>{const service=getSelectedService();return {service,total:service?.price||0}};
 const updatePriceSummary=()=>{const p=getPriceBreakdown();
   byId("liveChoice").hidden=!p.service||currentBookingStep===4;
   byId("liveService").textContent=p.service?p.service.title+" · "+p.service.duration+" min":"";
   byId("livePrice").textContent=p.service?formatMoney(p.total):"";
   byId("reviewName").textContent=nameInput.value.trim();
   byId("reviewNumber").textContent=phoneInput.value.trim();
   document.querySelectorAll("[data-book-service]").forEach(b=>b.classList.toggle("chosen-rate",b.dataset.bookService===p.service?.value));
   basePriceOutput.textContent=totalPriceOutput.textContent=p.service?formatMoney(p.total):"—";updateReviewAppointment()};
  serviceSelect?.addEventListener("change",()=>{syncServiceChoiceButtons();if(timeInput)timeInput.value="";renderBookingCalendar();renderTimeButtons(selectedDateKey);findNextAvailable();updatePriceSummary();});
  clientType?.addEventListener("change",()=>{syncClientTypeButtons();updatePriceSummary();});
  clientTypeButtons.forEach(btn=>btn.addEventListener("click",()=>{if(!clientType)return;clientType.value=btn.dataset.clientType||"";clientType.dispatchEvent(new Event("change",{bubbles:true}));}));
  serviceChoiceButtons.forEach(btn=>btn.addEventListener("click",()=>{if(!serviceSelect)return;serviceSelect.value=btn.dataset.serviceValue||"";serviceSelect.dispatchEvent(new Event("change",{bubbles:true}));setHelpMessage("serviceHelp","Service selected. You can continue to choose your appointment.");}));
  document.querySelectorAll("[data-next-step]").forEach(btn=>btn.addEventListener("click",()=>{const next=Number(btn.dataset.nextStep);if(next===2&&!validateStepOne())return;if(next===3&&!validateStepTwo())return;if(next===4&&!validateDateAndTime())return;updatePriceSummary();goToBookingStep(next);}));
  document.querySelectorAll("[data-back-step]").forEach(btn=>btn.addEventListener("click",()=>goToBookingStep(Number(btn.dataset.backStep))));
  bookingProgressItems.forEach(item=>{
    const openReachedStep=()=>{const step=Number(item.dataset.progressStep);if(step<=maxReachedBookingStep)goToBookingStep(step);};
    item.addEventListener("click",openReachedStep);
    item.addEventListener("keydown",(event)=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();openReachedStep();}});
  });
  termsAgreement?.addEventListener("change",validateTerms);
  nameInput?.addEventListener("input",()=>{if(nameInput.value.trim())setHelpMessage("nameHelp","Please use the name you would like me to recognise your booking by.");});
  phoneInput?.addEventListener("input",()=>{if(phoneInput.value.trim())setHelpMessage("phoneHelp","Used only for your booking request and confirmation.");});
  syncClientTypeButtons();syncServiceChoiceButtons();updatePriceSummary();updateProgress();renderBookingCalendar();connectLiveSchedule();
  const serviceLinks=[...document.querySelectorAll("[data-book-service]")];
const openBookingFromService=control=>{serviceSelect.value=control.dataset.bookService;serviceSelect.dispatchEvent(new Event("change",{bubbles:true}));goToBookingStep(1,false);bookingForm.scrollIntoView({behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})};
  serviceLinks.forEach(control=>control.addEventListener("click",()=>openBookingFromService(control)));
  const savePendingRequest = async (price) => {
    if(!scheduleDb||!scheduleReady)return {saved:false,error:"Live booking database unavailable"};
    const start=timeInput.value,end=minutesToTime(timeToMinutes(start)+price.service.duration);
    const payload={day:selectedDateKey,start_time:start,end_time:end,blocked_until_time:end,duration_minutes:price.service.duration,buffer_minutes:0,kind:"booking",status:"pending",service:price.service.label,client_name:nameInput?.value.trim()||"",client_phone:phoneInput?.value.trim()||"",client_type:clientType?.value||"",client_notes:notesInput?.value.trim()||"",public_note:"",source:"website"};
    const {error}=await scheduleDb.from("appointments").insert(payload);return {saved:!error,error:error?.message||""};
  };
  bookingForm?.addEventListener("submit",async(event)=>{
    event.preventDefault();
    if(!validateStepOne()){goToBookingStep(1);return;}
    if(!validateStepTwo()){goToBookingStep(2);return;}
    if(!validateDateAndTime()){goToBookingStep(3);return;}
    if(!validateTerms()){goToBookingStep(4);return;}
    const whatsappWindow=window.open("about:blank","_blank");
    if(whatsappWindow) whatsappWindow.opener=null;
    await loadLiveSchedule();
    if(!validateDateAndTime()){whatsappWindow?.close();goToBookingStep(3);return;}
const price=getPriceBreakdown();
    const submit=bookingForm.querySelector("button[type=submit]");if(submit){submit.disabled=true;submit.textContent="Preparing request…";}
    const pending=await savePendingRequest(price);
    if(submit){submit.disabled=false;submit.textContent="Continue to WhatsApp";}
    byId("whatsapp-note").textContent=pending.saved?"Your request is pending. Send the message in WhatsApp to finish.":"Your request could not be saved. Please send the WhatsApp message to reach Jade.";
    const message = [
      "Hello Jade",
      "",
      "I'd like to request the following appointment:",
      "",
      `• Name: ${nameInput?.value.trim() || ""}`,
      `• WhatsApp: ${phoneInput?.value.trim() || ""}`,
      `• Client type: ${clientType?.selectedOptions?.[0]?.textContent || ""}`,
      `• Service: ${price.service?.label || ""}`,
      `• Total: ${formatMoney(price.total)}`,
`• Location: ${dailyLocations[selectedDateKey]||"Rosebank"}`,
`• Notes: ${notesInput?.value.trim()||"None"}`,
      `• Preferred appointment: ${formatDate(selectedDateKey)} at ${timeInput?.value || ""}`,
      "",
      "Please confirm if this appointment is available.",
      "",
      "Thank you"
    ].filter(Boolean).join("\n");
    const whatsappUrl=`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
    if(whatsappWindow) whatsappWindow.location.href=whatsappUrl; else window.location.href=whatsappUrl;
  });
  window.addEventListener("pagehide",()=>{if(scheduleDb)scheduleChannels.forEach(ch=>scheduleDb.removeChannel(ch));});
  // Keep the single gallery image and the full-screen viewer in sync.
  const gallery = byId("gallery");
  const viewer = byId("photoViewer");
  const full = byId("photoFull");
  const tiles = [...gallery.querySelectorAll(".photo-tile")];
  let photo = 0;
  function showPhoto(index) {
    photo = (index + tiles.length) % tiles.length;
    tiles.forEach((tile, i) => { tile.hidden = i !== photo; });
    const image = tiles[photo].querySelector("img");
    const position = (photo + 1) + " / " + tiles.length;
    byId("galleryPosition").textContent = position;
    byId("photoCount").textContent = position;
    if (viewer.open) {
      full.src = image.src;
      full.alt = image.alt;
    }
  }
  tiles.forEach((tile, i) => tile.addEventListener("click", () => {
    viewer.showModal();
    document.body.classList.add("viewing-photo");
    showPhoto(i);
  }));
  for (const prefix of ["gallery", "photo"]) {
    byId(prefix + "Prev").addEventListener("click", () => showPhoto(photo - 1));
    byId(prefix + "Next").addEventListener("click", () => showPhoto(photo + 1));
  }
  byId("photoClose").addEventListener("click", () => viewer.close());
  viewer.addEventListener("close", () => {
    document.body.classList.remove("viewing-photo");
    tiles[photo].focus({ preventScroll: true });
  });
  for (const area of [viewer, byId("gallery-showcase")]) {
    let start = null;
    area.addEventListener("keydown", event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const onPhoto = gallery.contains(event.target);
      showPhoto(photo + (event.key === "ArrowLeft" ? -1 : 1));
      if (onPhoto) tiles[photo].focus({ preventScroll: true });
    });
    area.addEventListener("touchstart", event => {
      start = event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    area.addEventListener("touchcancel", () => { start = null; });
    area.addEventListener("touchend", event => {
      if (!start) return;
      const dx = event.changedTouches[0].clientX - start.clientX;
      const dy = event.changedTouches[0].clientY - start.clientY;
      start = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (event.cancelable) event.preventDefault();
        showPhoto(photo + (dx < 0 ? 1 : -1));
      }
    }, { passive: false });
  }
  showPhoto(0);
  [viewer,byId('gallery')].forEach(el=>['contextmenu','dragstart'].forEach(type=>el.addEventListener(type,e=>e.preventDefault())));
  // Open the relevant panel before following an anchor or jumping to a chosen rate.
  const panel = byId("bookingPanel");
  function revealSection(hash) {
    const target = byId(hash.slice(1));
    if (target?.matches("details.guide-row")) target.open = true;
    if (hash === "#booking" || hash === "#bookingPanel" || panel.contains(target)) panel.open = true;
  }
  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-book-service]")) panel.open = true;
    const anchor = event.target.closest('a[href^="#"]');
    if (anchor) revealSection(anchor.hash);
  }, true);
  window.addEventListener("hashchange", () => revealSection(location.hash));
  revealSection(location.hash);

  // Show a subtle divider when the navbar sticks.
  const header = byId("site-navigation");
  const updateHeader = () => header.classList.toggle("scrolled", window.scrollY > 36);
  window.addEventListener("scroll", updateHeader, { passive: true });
  updateHeader();
  if('IntersectionObserver' in window&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
    const fade=new IntersectionObserver(entries=>{
      entries.filter(e=>e.isIntersecting).forEach(e=>{e.target.classList.add('arrived');fade.unobserve(e.target)});
    });
    document.querySelectorAll('main .section-heading-block, .service-card, .philosophy-card, .booking-heading').forEach(el=>fade.observe(el));
  }
  // The same menu serves the compact and wide layouts.
  const menuToggle = byId("menuToggle");
  const mainNavigation = byId("mainNavigation");
  const mobileMenuQuery = window.matchMedia("(max-width: 900px)");
  const setMenuState = (isOpen, returnFocus = false) => {
    if (!menuToggle || !mainNavigation) return;
    mainNavigation.classList.toggle("is-open", isOpen);
    header.classList.toggle("with-menu", isOpen);
    if (isOpen) updateCurrentLink();
    menuToggle.setAttribute("aria-expanded", String(isOpen));
    menuToggle.setAttribute("aria-label", isOpen ? "Close navigation menu" : "Open navigation menu");
    if (returnFocus) menuToggle.focus();
  };
  menuToggle?.addEventListener("click", () => {
    setMenuState(menuToggle.getAttribute("aria-expanded") !== "true");
  });
  mainNavigation?.querySelectorAll('a[href^="#"]').forEach((link) => {
    link.addEventListener("click", () => {
      setMenuState(false);
    });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menuToggle?.getAttribute("aria-expanded") === "true") {
      setMenuState(false, true);
    }
  });
  for (const type of ["click", "focusin"]) {
    document.addEventListener(type, event => {
      if (!mainNavigation.contains(event.target)) setMenuState(false);
    });
  }
  const resetMenuForViewport = () => setMenuState(false);
  if (typeof mobileMenuQuery.addEventListener === "function") {
    mobileMenuQuery.addEventListener("change", resetMenuForViewport);
  } else {
    mobileMenuQuery.addListener(resetMenuForViewport);
  }
  // On wider screens the six primary links stay visible.
  const setMenuTarget = () => {
    menuToggle.setAttribute("aria-controls", mobileMenuQuery.matches ? "navigationLinks" : "moreLinks");
  };
  setMenuTarget();
  mobileMenuQuery.addEventListener?.("change", setMenuTarget);
  let pendingHighlight = false;
  const queueHighlight = () => {
    if (mobileMenuQuery.matches || pendingHighlight) return;
    pendingHighlight = true;
    requestAnimationFrame(() => {
      updateCurrentLink();
      pendingHighlight = false;
    });
  };
  window.addEventListener("scroll", queueHighlight, {passive: true});
  window.addEventListener("resize", queueHighlight, {passive: true});
  window.addEventListener("load", queueHighlight);
  // Mark the visible destination in the full menu or the compact drawer.
  function updateCurrentLink() {
    const links = [...mainNavigation.querySelectorAll('a[href^="#"]')];
    const position = Math.min(window.innerHeight * .43, header.offsetHeight + 180);
    const active = links.filter(link => {
      const rect = byId(link.hash.slice(1))?.getBoundingClientRect();
      return rect && rect.top <= position && rect.bottom >= position;
    });
    const current = active.find(link => link.hash === location.hash) || active[0];
    for (const link of links) {
      if (link === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  }
  document.addEventListener("visibilitychange", () => {
    document.querySelectorAll(".sparkles span").forEach((sparkle) => {
      sparkle.style.animationPlayState = document.hidden ? "paused" : "running";
    });
  });
})();
