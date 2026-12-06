// src/lib/staff-words.ts — WHAT THE TEAM'S PAPER AND WALL SAY, IN THEIR LANGUAGE (pure). The studio copy of the visit
// ticket (lib/appointment-ticket), the turn sheet and statements on paper (components/turns/TurnPrint) and the board
// on the wall (turns/board) print their own words in English, Spanish, Vietnamese, Korean or Chinese. What the
// business or the client wrote (names, services, notes) and the day's activity lines print as they were written, and
// the client's half of the ticket stays in English. Each team member's language is the one they chose for team chat
// (staff.chatLanguage); a screen or printer can be set to one of its own. (Have a team member who speaks each language
// read new words before they ship.)

export type StaffLang = 'en' | 'es' | 'vi' | 'ko' | 'zh';
export const STAFF_LANGS: [StaffLang, string][] = [['en', 'English'], ['es', 'Español'], ['vi', 'Tiếng Việt'], ['ko', '한국어'], ['zh', '中文']];
export const staffLangOf = (v: any): StaffLang => (['en', 'es', 'vi', 'ko', 'zh'].includes(String(v)) ? String(v) as StaffLang : 'en');
/** This device's choice for the tickets and day sheets it prints, kept on the device. */
export const STAFF_LANG_KEY = 'cf-staff-print-lang';
/** The locale for times, dates and numbers in each language. */
export const STAFF_LOCALE: Record<StaffLang, string> = { en: 'en-US', es: 'es-US', vi: 'vi-VN', ko: 'ko-KR', zh: 'zh-CN' };

/** A length of time in hours and minutes, in a language's own words. Empty for none. */
const hm = (mins: number, h: (n: number) => string, m: (n: number) => string, sep: string) => {
  const t = Math.round(Number(mins) || 0); if (t <= 0) return '';
  const hh = Math.floor(t / 60); const mm = t % 60;
  return hh ? (mm ? `${h(hh)}${sep}${m(mm)}` : h(hh)) : m(mm);
};
const num = (lang: StaffLang) => (n: number) => n.toLocaleString(STAFF_LOCALE[lang], { maximumFractionDigits: 2 });

export type StaffWords = {
  lang: StaffLang; locale: string; num: (n: number) => string;
  // The studio copy of the visit ticket
  appointmentTicket: string; walkInTicket: string; provider: string; station: string; stations: string; serviceTotal: string; deposit: string;
  contact: string; confirmation: string; addOns: string; clientRequest: string; serviceNote: string; loungeOrders: string; scanTitle: string;
  scanner: string; scanHint: string; printed: string; timeTbc: string; inLine: string; placeInLine: (n: number) => string; duration: (mins: number) => string;
  // The team copy on a receipt printer
  teamCopy: string; servicesList: string; total: string; depositPaid: string; party: (n: number) => string; firstVisit: string; nthVisit: (n: number) => string;
  lastVisit: (service: string, who: string | null, date: string) => string; teamNotes: string; safety: string; scanDesk: string;
  // A turn
  turn: string; turnN: (name: string, n: number) => string; turns: (n: number) => string; askedForByName: string; givenAsTurn: string;
  givenBy: (who: string) => string; wasNext: (who: string) => string; countsAs: string;
  // The day sheet and a statement
  dailyStatement: string; turnsToday: string; visits: string; services: string; skips: string; changedByHand: string; byWho: (who: string) => string;
  done: string; withClient: string; booked: string; heldKey: string; askedFor: string; turnsTitle: string; turnsInOrder: string; who: string;
  peopleWord: (n: number) => string; payFromPayroll: string; activity: string; oldestFirst: string; noVisits: string; noTurnsYet: string; none: string;
  going: (n: string) => string; finished: (n: string) => string; srcWalkIn: string; srcOnline: string; srcBooked: string; srcAddOn: string;
  methodEach: string; methodTicket: string; methodDollar: string; askedNoTurn: string; askedHalf: string; askedFull: string;
  // The board on the wall
  next: string; then: string; free: string; onBreak: string; bookedAt: string; nobody: string; off: string; updated: string; back: string; freeAbout: (time: string) => string;
};

export const STAFF_WORDS: Record<StaffLang, StaffWords> = {
  en: {
    lang: 'en', locale: STAFF_LOCALE.en, num: num('en'),
    freeAbout: (t) => `Free about ${t}`,
    teamCopy: 'Team copy', servicesList: 'Services', total: 'Total', depositPaid: 'Deposit paid', party: (n) => `Party of ${n}`, firstVisit: 'First visit', nthVisit: (n) => `Visit ${n}`,
    lastVisit: (sv, w, d) => `Last time: ${sv}${w ? ` with ${w}` : ''}, ${d}`, teamNotes: 'Notes for the team', safety: 'A safety answer came in before this visit. Read it in the app before starting.', scanDesk: 'Scan at the desk to open this visit.',
    appointmentTicket: 'Appointment ticket', walkInTicket: 'Walk-in ticket', provider: 'Provider', station: 'Station', stations: 'Stations', serviceTotal: 'Service total',
    deposit: 'Deposit', contact: 'Contact', confirmation: 'Confirmation', addOns: 'Add-ons', clientRequest: 'Client request', serviceNote: 'Service note',
    loungeOrders: 'Lounge orders', scanTitle: 'Scan to pull this ticket up', scanner: 'Desk scanner',
    scanHint: 'Scan with the desk scanner to open this visit, or type the code into the search.', printed: 'Printed', timeTbc: 'Time to be confirmed',
    inLine: 'In line', placeInLine: (n) => `Number ${n} in line`,
    duration: (m) => hm(m, (h) => `${h} ${h === 1 ? 'hour' : 'hours'}`, (n) => `${n} ${n === 1 ? 'minute' : 'minutes'}`, ' '),
    turn: 'Turn', turnN: (name, n) => `${name}, turn ${n}`, turns: (n) => (n === 0 ? 'No turn' : n === 0.5 ? 'Half a turn' : n === 1 ? '1 turn' : `${num('en')(n)} turns`),
    askedForByName: 'Asked for by name', givenAsTurn: 'Given as a turn', givenBy: (w) => `Given by ${w}`, wasNext: (w) => `${w} was next`, countsAs: 'Counts as',
    dailyStatement: 'Daily statement', turnsToday: 'Turns today', visits: 'Visits', services: 'Services', skips: 'Skips', changedByHand: 'Changed by hand', byWho: (w) => `by ${w}`,
    done: 'Done', withClient: 'With a client', booked: 'Booked', heldKey: 'Booked, the turn is held', askedFor: 'Asked for', turnsTitle: 'Turns', turnsInOrder: 'Turns, in order', who: 'Who',
    peopleWord: (n) => (n === 1 ? 'person' : 'people'), payFromPayroll: 'Pay comes from payroll.', activity: 'Activity', oldestFirst: 'oldest first', noVisits: 'No visits',
    noTurnsYet: 'No turns yet', none: 'None', going: (n) => `${n} going`, finished: (n) => `${n} finished`, srcWalkIn: 'walk-in', srcOnline: 'online', srcBooked: 'booked', srcAddOn: 'add-on',
    methodEach: 'One turn each visit', methodTicket: 'Counted by the ticket', methodDollar: 'Counted by the dollar',
    askedNoTurn: 'Asked for by name uses no turn.', askedHalf: 'Asked for by name uses half a turn.', askedFull: 'Asked for by name uses a full turn.',
    next: 'Next up', then: 'Then', free: 'Free', onBreak: 'On a break', bookedAt: 'booked at', nobody: 'Nobody is in line yet.', off: 'Turns are off.', updated: 'Updated', back: 'Back',
  },
  es: {
    lang: 'es', locale: STAFF_LOCALE.es, num: num('es'),
    freeAbout: (t) => `Libre hacia las ${t}`,
    teamCopy: 'Copia del equipo', servicesList: 'Servicios', total: 'Total', depositPaid: 'Depósito pagado', party: (n) => `Grupo de ${n}`, firstVisit: 'Primera visita', nthVisit: (n) => `Visita ${n}`,
    lastVisit: (sv, w, d) => `La última vez: ${sv}${w ? ` con ${w}` : ''}, ${d}`, teamNotes: 'Notas para el equipo', safety: 'Llegó una respuesta de seguridad antes de esta visita. Léala en la app antes de empezar.', scanDesk: 'Escanee en recepción para abrir esta visita.',
    appointmentTicket: 'Ticket de cita', walkInTicket: 'Ticket sin cita', provider: 'Profesional', station: 'Estación', stations: 'Estaciones', serviceTotal: 'Total del servicio',
    deposit: 'Depósito', contact: 'Contacto', confirmation: 'Confirmación', addOns: 'Extras', clientRequest: 'Petición del cliente', serviceNote: 'Nota del servicio',
    loungeOrders: 'Pedidos de la sala', scanTitle: 'Escanee para abrir este ticket', scanner: 'Escáner de recepción',
    scanHint: 'Escanee con el escáner de recepción para abrir esta visita, o escriba el código en la búsqueda.', printed: 'Impreso', timeTbc: 'Hora por confirmar',
    inLine: 'En la fila', placeInLine: (n) => `Número ${n} en la fila`,
    duration: (m) => hm(m, (h) => `${h} ${h === 1 ? 'hora' : 'horas'}`, (n) => `${n} ${n === 1 ? 'minuto' : 'minutos'}`, ' '),
    turn: 'Turno', turnN: (name, n) => `${name}, turno ${n}`, turns: (n) => (n === 0 ? 'Sin turno' : n === 0.5 ? 'Medio turno' : n === 1 ? '1 turno' : `${num('es')(n)} turnos`),
    askedForByName: 'Solicitado por nombre', givenAsTurn: 'Dado por turno', givenBy: (w) => `Dado por ${w}`, wasNext: (w) => `${w} era el siguiente`, countsAs: 'Cuenta como',
    dailyStatement: 'Resumen del día', turnsToday: 'Turnos de hoy', visits: 'Visitas', services: 'Servicios', skips: 'Turnos saltados', changedByHand: 'Cambiado a mano', byWho: (w) => `por ${w}`,
    done: 'Terminado', withClient: 'Con un cliente', booked: 'Reservado', heldKey: 'Reservado, el turno está apartado', askedFor: 'Solicitado', turnsTitle: 'Turnos', turnsInOrder: 'Turnos, en orden', who: 'Quién',
    peopleWord: (n) => (n === 1 ? 'persona' : 'personas'), payFromPayroll: 'El pago sale de la nómina.', activity: 'Actividad', oldestFirst: 'del más antiguo al más reciente', noVisits: 'Sin visitas',
    noTurnsYet: 'Todavía sin turnos', none: 'Ninguno', going: (n) => `${n} en curso`, finished: (n) => `${n} terminados`, srcWalkIn: 'sin cita', srcOnline: 'en línea', srcBooked: 'reservado', srcAddOn: 'extra',
    methodEach: 'Un turno por visita', methodTicket: 'Contado por el ticket', methodDollar: 'Contado por dólar',
    askedNoTurn: 'Si lo piden por nombre, no usa turno.', askedHalf: 'Si lo piden por nombre, usa medio turno.', askedFull: 'Si lo piden por nombre, usa un turno completo.',
    next: 'Sigue', then: 'Después', free: 'Libre', onBreak: 'En descanso', bookedAt: 'cita a las', nobody: 'Todavía no hay nadie en la fila.', off: 'Los turnos están desactivados.', updated: 'Actualizado', back: 'Volver',
  },
  vi: {
    lang: 'vi', locale: STAFF_LOCALE.vi, num: num('vi'),
    freeAbout: (t) => `Rảnh khoảng ${t}`,
    teamCopy: 'Bản cho thợ', servicesList: 'Dịch vụ', total: 'Tổng cộng', depositPaid: 'Đã cọc', party: (n) => `Nhóm ${n} người`, firstVisit: 'Lần đầu đến', nthVisit: (n) => `Lần thứ ${n}`,
    lastVisit: (sv, w, d) => `Lần trước: ${sv}${w ? ` với ${w}` : ''}, ${d}`, teamNotes: 'Ghi chú cho thợ', safety: 'Khách có trả lời về an toàn trước buổi hẹn. Xem trong ứng dụng trước khi làm.', scanDesk: 'Quét ở quầy để mở lượt khách này.',
    appointmentTicket: 'Phiếu hẹn', walkInTicket: 'Phiếu khách vãng lai', provider: 'Thợ', station: 'Bàn', stations: 'Bàn', serviceTotal: 'Tổng tiền dịch vụ',
    deposit: 'Tiền cọc', contact: 'Liên lạc', confirmation: 'Mã xác nhận', addOns: 'Dịch vụ thêm', clientRequest: 'Yêu cầu của khách', serviceNote: 'Ghi chú dịch vụ',
    loungeOrders: 'Món đã gọi', scanTitle: 'Quét để mở phiếu này', scanner: 'Máy quét ở quầy',
    scanHint: 'Quét bằng máy quét ở quầy để mở lượt khách này, hoặc gõ mã vào ô tìm kiếm.', printed: 'In lúc', timeTbc: 'Giờ sẽ được xác nhận',
    inLine: 'Đang chờ', placeInLine: (n) => `Số ${n} trong hàng chờ`,
    duration: (m) => hm(m, (h) => `${h} giờ`, (n) => `${n} phút`, ' '),
    turn: 'Lượt', turnN: (name, n) => `${name}, lượt ${n}`, turns: (n) => (n === 0 ? 'Không tính lượt' : n === 0.5 ? 'Nửa lượt' : `${num('vi')(n)} lượt`),
    askedForByName: 'Khách gọi tên', givenAsTurn: 'Tính theo lượt', givenBy: (w) => `Người giao: ${w}`, wasNext: (w) => `${w} là người kế tiếp`, countsAs: 'Tính là',
    dailyStatement: 'Tổng kết trong ngày', turnsToday: 'Lượt hôm nay', visits: 'Số khách', services: 'Tiền dịch vụ', skips: 'Lượt bỏ qua', changedByHand: 'Chỉnh tay', byWho: (w) => `bởi ${w}`,
    done: 'Xong', withClient: 'Đang có khách', booked: 'Đã hẹn', heldKey: 'Đã hẹn, lượt được giữ', askedFor: 'Khách gọi tên', turnsTitle: 'Lượt', turnsInOrder: 'Các lượt, theo thứ tự', who: 'Thợ',
    peopleWord: () => 'người', payFromPayroll: 'Tiền lương tính theo bảng lương.', activity: 'Hoạt động', oldestFirst: 'cũ nhất trước', noVisits: 'Chưa có khách',
    noTurnsYet: 'Chưa có lượt', none: 'Không có', going: (n) => `${n} đang làm`, finished: (n) => `${n} đã xong`, srcWalkIn: 'vãng lai', srcOnline: 'đặt online', srcBooked: 'đặt hẹn', srcAddOn: 'dịch vụ thêm',
    methodEach: 'Mỗi khách một lượt', methodTicket: 'Tính theo hóa đơn', methodDollar: 'Tính theo số tiền',
    askedNoTurn: 'Khách gọi tên không tính lượt.', askedHalf: 'Khách gọi tên tính nửa lượt.', askedFull: 'Khách gọi tên tính một lượt.',
    next: 'Đến lượt', then: 'Tiếp theo', free: 'Đang rảnh', onBreak: 'Đang nghỉ', bookedAt: 'có hẹn lúc', nobody: 'Chưa có ai trong hàng.', off: 'Chưa bật xếp lượt.', updated: 'Cập nhật lúc', back: 'Quay lại',
  },
  ko: {
    lang: 'ko', locale: STAFF_LOCALE.ko, num: num('ko'),
    freeAbout: (t) => `${t}쯤 가능`,
    teamCopy: '팀용', servicesList: '서비스', total: '합계', depositPaid: '예약금 결제', party: (n) => `${n}명 일행`, firstVisit: '첫 방문', nthVisit: (n) => `${n}번째 방문`,
    lastVisit: (sv, w, d) => `지난 방문: ${sv}${w ? ` (${w})` : ''}, ${d}`, teamNotes: '팀 메모', safety: '방문 전에 안전 관련 답변이 들어왔습니다. 시작하기 전에 앱에서 확인하세요.', scanDesk: '카운터에서 스캔하면 이 방문이 열립니다.',
    appointmentTicket: '예약 티켓', walkInTicket: '워크인 티켓', provider: '담당자', station: '자리', stations: '자리', serviceTotal: '서비스 합계',
    deposit: '예약금', contact: '연락처', confirmation: '확인 번호', addOns: '추가 서비스', clientRequest: '고객 요청', serviceNote: '서비스 메모',
    loungeOrders: '라운지 주문', scanTitle: '스캔해서 이 티켓 열기', scanner: '카운터 스캐너',
    scanHint: '카운터 스캐너로 스캔하면 이 방문이 열립니다. 검색창에 코드를 입력해도 됩니다.', printed: '인쇄', timeTbc: '시간 확인 예정',
    inLine: '대기 중', placeInLine: (n) => `대기 ${n}번`,
    duration: (m) => hm(m, (h) => `${h}시간`, (n) => `${n}분`, ' '),
    turn: '차례', turnN: (name, n) => `${name}, ${n}번째 차례`, turns: (n) => (n === 0 ? '차례 없음' : n === 0.5 ? '반 차례' : `${num('ko')(n)} 차례`),
    askedForByName: '지명 고객', givenAsTurn: '차례로 배정', givenBy: (w) => `배정: ${w}`, wasNext: (w) => `원래 다음 차례: ${w}`, countsAs: '계산',
    dailyStatement: '일일 내역', turnsToday: '오늘 차례', visits: '방문', services: '서비스', skips: '건너뜀', changedByHand: '수동 변경', byWho: (w) => `변경: ${w}`,
    done: '완료', withClient: '고객 응대 중', booked: '예약', heldKey: '예약, 차례가 잡혀 있음', askedFor: '지명', turnsTitle: '차례', turnsInOrder: '차례 순서', who: '이름',
    peopleWord: () => '명', payFromPayroll: '급여는 급여 명세에서 계산됩니다.', activity: '활동', oldestFirst: '오래된 순', noVisits: '방문 없음',
    noTurnsYet: '아직 차례 없음', none: '없음', going: (n) => `${n} 진행 중`, finished: (n) => `${n} 완료`, srcWalkIn: '워크인', srcOnline: '온라인', srcBooked: '예약', srcAddOn: '추가',
    methodEach: '방문마다 한 차례', methodTicket: '금액 구간으로 계산', methodDollar: '금액 단위로 계산',
    askedNoTurn: '지명 고객은 차례를 쓰지 않습니다.', askedHalf: '지명 고객은 반 차례를 씁니다.', askedFull: '지명 고객은 한 차례를 씁니다.',
    next: '다음 차례', then: '대기 순서', free: '가능', onBreak: '휴식 중', bookedAt: '예약', nobody: '아직 대기 중인 사람이 없습니다.', off: '차례 기능이 꺼져 있습니다.', updated: '업데이트', back: '뒤로',
  },
  zh: {
    lang: 'zh', locale: STAFF_LOCALE.zh, num: num('zh'),
    freeAbout: (t) => `约 ${t} 空闲`,
    teamCopy: '员工联', servicesList: '服务项目', total: '合计', depositPaid: '已付定金', party: (n) => `${n} 人同行`, firstVisit: '首次到店', nthVisit: (n) => `第 ${n} 次到店`,
    lastVisit: (sv, w, d) => `上次：${sv}${w ? `（${w}）` : ''}，${d}`, teamNotes: '团队备注', safety: '客人到店前提交了安全相关的回答。开始前请在应用中查看。', scanDesk: '在前台扫码打开此次服务。',
    appointmentTicket: '预约单', walkInTicket: '散客单', provider: '技师', station: '工位', stations: '工位', serviceTotal: '服务合计',
    deposit: '定金', contact: '联系方式', confirmation: '确认码', addOns: '附加项目', clientRequest: '客人要求', serviceNote: '服务备注',
    loungeOrders: '休息区点单', scanTitle: '扫码打开此单', scanner: '前台扫码枪',
    scanHint: '用前台扫码枪扫描即可打开此次服务，或在搜索中输入编码。', printed: '打印于', timeTbc: '时间待定',
    inLine: '排队中', placeInLine: (n) => `排队第 ${n} 位`,
    duration: (m) => hm(m, (h) => `${h}小时`, (n) => `${n}分钟`, ''),
    turn: '轮次', turnN: (name, n) => `${name}，第 ${n} 轮`, turns: (n) => (n === 0 ? '不计轮' : n === 0.5 ? '半轮' : `${num('zh')(n)} 轮`),
    askedForByName: '客人点名', givenAsTurn: '按轮分配', givenBy: (w) => `分配人：${w}`, wasNext: (w) => `原本轮到 ${w}`, countsAs: '计为',
    dailyStatement: '当日明细', turnsToday: '今日轮数', visits: '客人数', services: '服务额', skips: '跳过', changedByHand: '手动调整', byWho: (w) => `调整人：${w}`,
    done: '已完成', withClient: '服务中', booked: '已预约', heldKey: '已预约，轮次已保留', askedFor: '点名', turnsTitle: '轮次', turnsInOrder: '轮次顺序', who: '技师',
    peopleWord: () => '人', payFromPayroll: '工资以工资单为准。', activity: '记录', oldestFirst: '从早到晚', noVisits: '没有客人',
    noTurnsYet: '还没有轮次', none: '无', going: (n) => `${n} 进行中`, finished: (n) => `${n} 已完成`, srcWalkIn: '散客', srcOnline: '网上预约', srcBooked: '前台预约', srcAddOn: '附加',
    methodEach: '每位客人一轮', methodTicket: '按消费金额区间计轮', methodDollar: '按金额计轮',
    askedNoTurn: '客人点名不计轮。', askedHalf: '客人点名计半轮。', askedFull: '客人点名计一轮。',
    next: '下一位', then: '之后', free: '空闲', onBreak: '休息中', bookedAt: '预约于', nobody: '还没有人排队。', off: '轮次已关闭。', updated: '更新于', back: '返回',
  },
};

export const staffWords = (lang: any): StaffWords => STAFF_WORDS[staffLangOf(lang)];

/** This device's language for what it prints, or English. (Kept on the device; a private window may not keep it.) */
export function deviceStaffLang(): StaffLang {
  try { return typeof window === 'undefined' ? 'en' : staffLangOf(window.localStorage.getItem(STAFF_LANG_KEY)); } catch { return 'en'; }
}
export function setDeviceStaffLang(lang: StaffLang): void {
  try { window.localStorage.setItem(STAFF_LANG_KEY, lang); } catch { /* this device only */ }
}
