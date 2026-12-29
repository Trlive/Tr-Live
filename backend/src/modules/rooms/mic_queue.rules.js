// Mikrofon sırası: saf mantık.
// queue: [{user_id}] (en eski önce). eligible: Set<user_id> (odada ve koltukta olmayanlar).
export function pickNext(queue, eligible) {
  const drop = [];
  let next = null;
  for (const q of queue) {
    if (!eligible.has(q.user_id)) { drop.push(q.user_id); continue; }
    if (next === null) next = q.user_id;
  }
  return { next, drop };
}

/**
 * Konuklara açık ilk koltuk (index). Sesli odada 1 numaralı koltuk (index 0) boşken herkese açıktır → 0.
 * Görüntülü odada orası yayıncının yeridir, oda içi PK açıkken de oda sahibinin (hakem) yeridir → 1.
 */
export const guestSeatStart = (roomType, pkOpen = false) => (roomType === 'video' || pkOpen ? 1 : 0);

// Serbest, kilitli olmayan koltuk var mı? first: konuklara açık ilk koltuk (guestSeatStart).
export function hasFreeSeat(seatCount, lockedSeats, takenSeats, first = 1) {
  const locked = new Set(lockedSeats ?? []);
  const taken = new Set(takenSeats);
  for (let i = first; i < seatCount; i += 1) if (!locked.has(i) && !taken.has(i)) return true;
  return false;
}
