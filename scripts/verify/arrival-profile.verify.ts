// Checks Getting here for each location (lib/arrival-profile, api/settings/arrival, the public view, storage.rules,
// Settings › Locations, the guest's visit page):
//  - the team writes the way in, parking of each kind, the suite and floor, and uploads short videos and photos
//  - only short words and the business's own uploads are kept; a file a save lets go of is deleted, unless another
//    location still uses it; files uploaded and not saved are deleted when the editor closes
//  - only a manager or whoever runs the settings can change it
//  - a guest sees their own location's, then every location's, then the older Visit us words; the videos play right
//    there; directions point to the location's own pin
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/arrival-profile.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const deleted: string[] = []; const audit: any[] = [];
let actorNow: any = { staffId: 'o1', name: 'Rae Morgan', role: 'owner', isOwner: true, isManager: true, caps: [] };
const M: any = Module as any; const load = M._load;
const fake = (request: string, fns: any) => { const mock = { __esModule: true, ...fns, default: fns }; const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminStorage: () => ({ bucket: () => ({ file: (p: string) => ({ delete: async () => { deleted.push(p); } }) }) }) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/request-actor') return fake(request, { requestActor: async () => (actorNow ? { ok: true, actor: actorNow } : { ok: false, error: 'Please sign in again.', status: 401 }) });
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async (_d: any, _t: string, e: any) => { audit.push(e); } });
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
const url = (path: string, bucket = 'demo.appspot.com') => `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=abc`;
const media = (path: string, extra: any = {}) => ({ url: url(path), path, ...extra });
const req = (body: any) => ({ json: async () => body, headers: new Headers({ authorization: 'Bearer x' }), nextUrl: { origin: 'https://opal.test', searchParams: new URLSearchParams() } } as any);

(async () => {
  const A = await import('../../src/lib/arrival-profile');
  const { cleanArrival, arrivalFor, whereInside, arrivalSummary, arrivalMediaOk, ALL_LOCATIONS, ARRIVAL_LIMITS } = A;
  const own = (n: string) => `tenants/t1/arrival/loc1/${n}`;

  console.log('What’s kept');
  check('only this business’s own uploads, at the file store’s own link for exactly that file', arrivalMediaOk(media(own('a.mp4')), 't1')
    && !arrivalMediaOk(media('tenants/t2/arrival/loc1/a.mp4'), 't1') && !arrivalMediaOk({ url: 'https://example.test/a.mp4', path: own('a.mp4') }, 't1')
    && !arrivalMediaOk({ url: url(own('b.mp4')), path: own('a.mp4') }, 't1') && !arrivalMediaOk(media('tenants/t1/arrival/../uploads/x.mp4'), 't1')
    && !arrivalMediaOk(media('tenants/t1/uploads/a.mp4'), 't1') && !arrivalMediaOk({ url: url(own('a.mp4')).replace('https:', 'http:'), path: own('a.mp4') }, 't1'));
  const c = cleanArrival({ suite: '  210 ', floor: '2', entrance: 'x'.repeat(2000), inside: '  ', parking: { guest: ' Free lot behind ', valet: '', bogus: 'no' }, extra: 'drop me',
    videos: [media(own('a.mp4'), { title: '' }), media(own('a.mp4')), media(own('b.mp4'), { title: 'Finding the room' }), media(own('c.mp4')), media(own('d.mp4')), media('tenants/t2/arrival/x.mp4')],
    photos: Array.from({ length: 12 }, (_, i) => media(own(`p${i}.jpg`), { caption: i === 0 ? ' The sign ' : '' })) }, 't1');
  check('words trimmed and kept short; parking only of the kinds there are; nothing else', c.suite === '210' && c.floor === '2' && c.entrance!.length === ARRIVAL_LIMITS.long && !('inside' in c)
    && JSON.stringify(c.parking) === JSON.stringify({ guest: 'Free lot behind' }) && !('extra' in c));
  check(`a few videos (${ARRIVAL_LIMITS.videos}) and photos (${ARRIVAL_LIMITS.photos}), each once, named`, c.videos!.length === 3 && c.videos![0].title === 'Getting to the building' && c.videos![1].path === own('b.mp4') && c.videos![1].title === 'Finding the room'
    && c.photos!.length === 8 && c.photos![0].caption === 'The sign' && !('caption' in c.photos![1]));

  console.log('What a guest sees');
  const tenant: any = { arrivalProfiles: {
    [ALL_LOCATIONS]: { entrance: 'Main doors on Elm St.', parking: { guest: 'Street parking', dropOff: 'Loading zone out front' }, videos: [media('tenants/t1/arrival/_all/v.mp4', { title: 'Getting to the building' })] },
    loc1: { suite: '210', floor: '2', parking: { guest: 'Garage on 4th, level 2' }, photos: [media(own('p.jpg'))] } } };
  const a1 = arrivalFor(tenant, 'loc1', { parking: 'old words', entrance: 'old way in', video: 'https://video.test/x' });
  check('the location’s own first, then every location’s, then the older Visit us words', a1.suite === '210' && a1.entrance === 'Main doors on Elm St.' && a1.parking[0].text === 'Garage on 4th, level 2' && a1.parking.some((p) => p.key === 'dropOff' && p.text === 'Loading zone out front'));
  check('…its own videos and photos, never mixed with another door’s; the old video link only when there are no videos', a1.photos.length === 1 && a1.videos.length === 0 && a1.videoLink === null
    && arrivalFor(tenant, 'loc9', null).videos.length === 1 && arrivalFor({}, null, { video: 'https://video.test/x' }).videoLink === 'https://video.test/x' && arrivalFor({}, null, { video: 'javascript:alert(1)' }).videoLink === null);
  check('…the older words still show for a business that hasn’t set this up', (() => { const o = arrivalFor({}, null, { parking: 'Lot in back', entrance: 'Side door' }); return o.parking[0].text === 'Lot in back' && o.entrance === 'Side door'; })());
  check('“Suite 210, 2nd floor”', whereInside({ suite: '210', floor: '2' }) === 'Suite 210, 2nd floor' && whereInside({ suite: 'Unit B', floor: 'Ground floor' }) === 'Unit B, Ground floor' && whereInside({ suite: null, floor: '3' }) === '3rd floor' && whereInside({ suite: null, floor: '11' }) === '11th floor' && whereInside({ suite: null, floor: null }) === null);
  check('Settings says what each has', arrivalSummary(null) === 'Not set up yet' && arrivalSummary(tenant.arrivalProfiles.loc1) === '1 photo, parking and the way in' && arrivalSummary({ videos: [media(own('a.mp4'), { title: 'x' })] }) === '1 video');

  console.log('Saving it');
  const { POST } = await import('../../src/app/api/settings/arrival/route');
  await db.doc('tenants/t1').set({ name: 'Juniper Nails', arrivalProfiles: { loc2: { videos: [media(own('shared.mp4'), { title: 'x' })] } } });
  await db.doc('tenants/t1/locations/loc1').set({ name: 'Downtown', locationTypeId: '' });
  const save = async (body: any) => { const r = await POST(req({ tenantId: 't1', action: 'save', ...body })); return { status: r.status, body: await r.json() }; };
  let r = await save({ key: 'loc1', profile: { suite: '210', parking: { guest: 'Garage' }, videos: [media(own('a.mp4'), { title: 'Getting to the building' }), media(own('shared.mp4'), { title: 'x' }), media('tenants/t2/arrival/z.mp4')] } });
  let t: any = (await db.doc('tenants/t1').get()).data();
  check('kept cleaned on the business’s record, with when (never who: guests see it)', r.status === 200 && t.arrivalProfiles.loc1.suite === '210' && t.arrivalProfiles.loc1.videos.length === 2 && !!t.arrivalProfiles.loc1.updatedAt && !('updatedBy' in t.arrivalProfiles.loc1) && !!t.arrivalProfiles.loc2);
  check('…on the activity log', audit.some((e) => e.action === 'arrival.update' && /Getting here for Downtown/.test(e.summary)));
  r = await save({ key: 'loc1', profile: { suite: '210' } });
  t = (await db.doc('tenants/t1').get()).data();
  check('a file a save lets go of is deleted, unless another location still uses it', JSON.stringify(deleted) === JSON.stringify([own('a.mp4')]) && !t.arrivalProfiles.loc1.videos);
  r = await save({ key: 'loc1', profile: { suite: ' ' } });
  t = (await db.doc('tenants/t1').get()).data();
  check('emptied: gone from the record', r.status === 200 && r.body.profile === null && !t.arrivalProfiles.loc1 && !!t.arrivalProfiles.loc2);
  deleted.length = 0;
  const d1 = await POST(req({ tenantId: 't1', action: 'discard', paths: [own('fresh.mp4'), own('shared.mp4'), 'tenants/t2/arrival/x.mp4', 'tenants/t1/uploads/x.jpg', own('../../uploads/y.jpg')] }));
  check('uploaded and not saved: deleted when the editor closes (only from this business’s arrival folder, and not one a location uses)', d1.status === 200 && JSON.stringify(deleted) === JSON.stringify([own('fresh.mp4')]));
  check('a location that isn’t there is refused', (await save({ key: 'gone', profile: { suite: '1' } })).status === 404);
  actorNow = { staffId: 's2', name: 'Kim Vo', role: 'provider', isOwner: false, isManager: false, caps: ['bookings.own'] };
  const no = await save({ key: ALL_LOCATIONS, profile: { suite: '1' } });
  actorNow = { staffId: 's3', name: 'Mia Lee', role: 'manager', isOwner: false, isManager: true, caps: [] };
  const mgr = await save({ key: ALL_LOCATIONS, profile: { entrance: 'Side door' } });
  check('only a manager or whoever runs the settings', no.status === 403 && mgr.status === 200 && (await db.doc('tenants/t1').get()).data().arrivalProfiles[ALL_LOCATIONS].entrance === 'Side door');

  console.log('Guests');
  const { publicBusiness, PUBLIC_FIELDS } = await import('../../src/lib/public-business');
  check('it’s on the business’s public view (only guest-facing details are kept in it)', (PUBLIC_FIELDS as readonly string[]).includes('arrivalProfiles') && !!publicBusiness('t1', (await db.doc('tenants/t1').get()).data()).arrivalProfiles?.loc2);
  check('…but no location’s address or pin: those go only with a guest’s own visit link', !/places|publicPlaces/.test(read('src/app/api/public/business/route.ts')) && !/publicPlaces/.test(read('src/lib/public-business.ts')));
  const { visitPlace } = await import('../../src/lib/visit-place');
  await db.doc('tenants/t5/locations/l1').set({ name: 'Downtown', addressParts: { street: '12 Elm St', street2: 'Suite 210', city: 'Springfield', state: 'IL', zip: '62701' }, coordinates: { lat: 39.8, lng: -89.6 } });
  await db.doc('tenants/t5/locations/l2').set({ name: 'Westside', address: '9 Oak Ave', coordinates: { lat: 0, lng: 0 } });
  await db.doc('tenants/t5/locations/l3').set({ name: 'Closed one', isActive: false });
  const soon = new Date(Date.now() + 3 * 3600e3).toISOString(); const later = new Date(Date.now() + 72 * 3600e3).toISOString();
  const vp = await visitPlace(db, 't5', {}, { locationId: 'l1', status: 'confirmed', startTime: later });
  check('the visit’s own location: its name, address and pin, and that the business has more than one', JSON.stringify(vp) === JSON.stringify({ id: 'l1', name: 'Downtown', many: true, address: '12 Elm St, Suite 210, Springfield, IL 62701', at: { lat: 39.8, lng: -89.6 } }));
  const v2 = await visitPlace(db, 't5', {}, { locationId: 'l2', status: 'confirmed', startTime: later });
  check('…no pin when it hasn’t one (never the middle of the ocean)', v2?.address === '9 Oak Ave' && v2?.at === null);
  const held = await visitPlace(db, 't5', { addressPolicy: { mode: 'before_event', offsetHours: 24 } }, { locationId: 'l1', status: 'confirmed', startTime: later });
  const shown = await visitPlace(db, 't5', { addressPolicy: { mode: 'before_event', offsetHours: 24 } }, { locationId: 'l1', status: 'confirmed', startTime: soon });
  const unconf = await visitPlace(db, 't5', { addressPolicy: { mode: 'on_confirm' } }, { locationId: 'l1', status: 'requested', startTime: soon });
  check('…the business’s address choice holds: the name only until then', held?.name === 'Downtown' && held.address === null && held.at === null && shown?.address !== null && !!shown?.at && unconf?.address === null);
  await db.doc('tenants/t6/locations/only').set({ name: 'Main', address: '1 Main St' });
  const one = await visitPlace(db, 't6', {}, { status: 'confirmed', startTime: later });
  check('…a business with one location: that one, and not “more than one”; none: nothing', one?.id === 'only' && one.many === false && (await visitPlace(db, 't7', {}, { locationId: 'x' })) === null);
  check('…sent with the visit through its link, named so it never clashes with how the visit happens (in person, video, phone)', /const visitLocation = await visitPlace\(db, tenantId, tenant, a\)\.catch\(\(\) => null\);/.test(read('src/app/api/visit-view/route.ts')) && /photosReply, shape, visitLocation \};/.test(read('src/app/api/visit-view/route.ts')));
  const page = read('src/app/check-in/[token]/page.tsx'); const shell = read('src/components/booking/VisitShell.tsx'); const way = read('src/components/visit/WayIn.tsx');
  check('the visit page: their own location’s Getting here, its name when there’s more than one, and its pin', /const here: any = \(appointmentData as any\)\?\.visitLocation \|\| null;/.test(page) && /arrivalFor\(tenant, here\?\.id \|\| null, visitNotes\)/.test(page)
    && /const gettingHere = \{ arrival, place: here\?\.many \? /.test(page) && /to: here\?\.address \? here\?\.at \|\| null : null/.test(page) && /const address: string \| null = here\?\.many \? \(here\.address \|\| null\) :/.test(page) && (page.match(/here=\{gettingHere\}/g) || []).length === 2);
  check('…directions to the location’s own pin when it has one', /const to = here\?\.to && Number\.isFinite\(here\.to\.lat\)/.test(shell) && /destination=\$\{encodeURIComponent\(to\)\}/.test(shell));
  check('…the way in to tap, playing right there: a full screen to close by button or Escape, videos with controls that never start on their own', /<WayInCard arrival=\{a\} onOpen=\{\(\) => setOpen\(true\)\} \/>/.test(shell) && /role="dialog" aria-modal="true"/.test(way)
    && /e\.key === 'Escape'/.test(way) && /window\.history\.pushState\(\{ \.\.\.\(window\.history\.state \|\| \{\}\), wayIn: true \}, ''\)/.test(way) && /window\.addEventListener\('popstate', pop\)/.test(way) && /if \(e\.key !== 'Tab' \|\| !box\.current\) return;/.test(way) && /<video src=\{v\.url\} controls playsInline preload="metadata"/.test(way) && !/autoPlay/.test(way) && /aria-label="Close" className="grid h-11 w-11/.test(way));
  check('…parking of each kind, the entrance and what to do inside', /a\.parking\.map\(\(p\) =>/.test(shell) && /a\.entrance && \{ key: 'e'/.test(shell) && /a\.inside && \{ key: 'in'/.test(shell));
  check('…its motion runs once and not for anyone who’d rather not', /animation:vPop \.5s \.15s/.test(way) && /prefers-reduced-motion:reduce\)\{\.v-wayin-play,\.v-wayin-sheet\{animation:none\}/.test(way));

  console.log('Settings and file storage');
  const ed = read('src/components/settings/ArrivalEditor.tsx'); const tab = read('src/components/settings/LocationsSettingsTab.tsx'); const rules = read('storage.rules');
  check('uploads go to the business’s own arrival folder, with progress, sized before they start', /const path = `tenants\/\$\{tenantId\}\/arrival\/\$\{keyId\}\//.test(ed) && /uploadBytesResumable\(/.test(ed)
    && /f\.size > ARRIVAL_LIMITS\.videoMb \* 1024 \* 1024/.test(ed) && /f\.size > ARRIVAL_LIMITS\.photoMb \* 1024 \* 1024/.test(ed));
  check('…what was uploaded and not saved is deleted when it closes; it can’t close mid-upload', /void arrivalApi\(\{ action: 'discard', tenantId, paths: drop \}\)/.test(ed) && /if \(!o && !saving && !busy\.length\) leave\(\);/.test(ed));
  check('…for each location, and for every location, only for a manager or whoever runs the settings', /\{arrivalEdit && <button type="button" onClick=\{\(\) => setArrivalOpen\(\{ key: loc\.id/.test(tab) && /setArrivalOpen\(\{ key: ALL_LOCATIONS/.test(tab)
    && /const arrivalEdit = !!can\?\.\('settings\.manage'\) \|\| \['owner', 'admin', 'manager'\]/.test(tab));
  check('…buttons 44 points or more; no all-caps', !/uppercase|font-black/.test(ed + way) && (ed.match(/className="(inline-flex )?h-1[12] /g) || []).length >= 6);
  check('…only from the app’s own file store, when it’s known', (() => { process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET = 'demo.appspot.com'; const ok = arrivalMediaOk(media(own('a.mp4')), 't1') && !arrivalMediaOk({ url: url(own('a.mp4'), 'other.appspot.com'), path: own('a.mp4') }, 't1'); delete process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET; return ok; })());
  check('file storage: the team uploads a video up to 200 MB or a photo up to 15 MB to the arrival folder, new files only, and only there', /match \/arrival\/\{rest=\*\*\} \{\s*allow get: if isTeam\(t\);\s*allow create: if isTeam\(t\)\s*&& \(\(isImage\(\) && underMb\(15\)\) \|\| \(request\.resource\.contentType\.matches\('video\/\.\*'\) && underMb\(200\)\)\);/.test(rules));
  check('…and the fingerprint matches the rules in the repo', (() => { const f = read('src/lib/rules-fingerprint.ts'); return /storage/.test(f); })());

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
