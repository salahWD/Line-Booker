// Appointment slots published by owners, and the capacity counter on each slot.
import { and, eq, asc, gt, sql, inArray } from 'drizzle-orm';
import { appointmentSlots, appointments } from './schema/index.js';
import { exec, one, rows, affected, updateOne, numbers } from './db-helpers.js';

export async function findById(id, tx) {
  return one(await exec(tx).select().from(appointmentSlots).where(eq(appointmentSlots.id, id)));
}

/** Bulk insert; slots that already exist (same department + start) are skipped. Returns the inserted count. */
export async function insertMany(slots, tx) {
  if (!slots.length) return 0;
  // INSERT IGNORE skips duplicates of `slots_department_start_uq`; affectedRows counts the new rows.
  const result = await exec(tx).insert(appointmentSlots).ignore().values(slots);
  return affected(result);
}

export async function listDay(departmentId, localDate, tx) {
  return exec(tx)
    .select()
    .from(appointmentSlots)
    .where(and(eq(appointmentSlots.departmentId, departmentId), eq(appointmentSlots.localDate, localDate)))
    .orderBy(asc(appointmentSlots.startsAt));
}

/** Days that still have at least one bookable slot, with how many places are left. */
export async function bookableDates(departmentId, earliest, lastDate, tx) {
  const result = await rows(
    sql`
      select local_date as date, sum(capacity - reserved_count) as remaining
      from appointment_slots
      where department_id = ${departmentId} and is_open and reserved_count < capacity
        and starts_at >= ${earliest} and local_date <= ${lastDate}
      group by local_date
      order by local_date
    `,
    tx,
  );
  return numbers(result, ['remaining']);
}

export async function bookableSlots(departmentId, localDate, earliest, tx) {
  return exec(tx)
    .select()
    .from(appointmentSlots)
    .where(
      and(
        eq(appointmentSlots.departmentId, departmentId),
        eq(appointmentSlots.localDate, localDate),
        eq(appointmentSlots.isOpen, true),
        sql`${appointmentSlots.reservedCount} < ${appointmentSlots.capacity}`,
        gt(appointmentSlots.startsAt, earliest),
      ),
    )
    .orderBy(asc(appointmentSlots.startsAt));
}

/**
 * Takes one place on a slot — the heart of "no overbooking".
 * The WHERE clause and the increment run as one statement on a locked row, so when
 * many customers book the last place at the same moment exactly one UPDATE succeeds.
 * Returns the slot, or null when it is full/closed.
 */
export async function reserve(slotId, tx) {
  return updateOne(
    appointmentSlots,
    slotId,
    { reservedCount: sql`${appointmentSlots.reservedCount} + 1` },
    tx,
    eq(appointmentSlots.isOpen, true),
    sql`${appointmentSlots.reservedCount} < ${appointmentSlots.capacity}`,
  );
}

/** Gives a place back (cancellation, expiry, rejection, reschedule). */
export async function release(slotId, tx) {
  await exec(tx)
    .update(appointmentSlots)
    .set({ reservedCount: sql`greatest(${appointmentSlots.reservedCount} - 1, 0)` })
    .where(eq(appointmentSlots.id, slotId));
}

export async function setOpen(slotId, isOpen, tx) {
  return updateOne(appointmentSlots, slotId, { isOpen }, tx);
}

export async function closeDay(departmentId, localDate, tx) {
  const result = await exec(tx)
    .update(appointmentSlots)
    .set({ isOpen: false })
    .where(and(eq(appointmentSlots.departmentId, departmentId), eq(appointmentSlots.localDate, localDate), eq(appointmentSlots.isOpen, true)));
  return affected(result);
}

/** Deletes a slot only if no appointment (of any status) ever used it. */
export async function deleteIfUnused(slotId, tx) {
  const result = await exec(tx)
    .delete(appointmentSlots)
    .where(
      and(
        eq(appointmentSlots.id, slotId),
        sql`not exists (select 1 from ${appointments} where ${appointments.slotId} = ${slotId})`,
      ),
    );
  return affected(result) > 0;
}

/** Booked customers per slot (owner calendar). */
export async function bookingsBySlot(slotIds, tx) {
  if (!slotIds.length) return {};
  const result = await exec(tx)
    .select({ slotId: appointments.slotId, count: sql`count(*)`.mapWith(Number) })
    .from(appointments)
    .where(and(inArray(appointments.slotId, slotIds), inArray(appointments.status, ['held', 'pending', 'confirmed'])))
    .groupBy(appointments.slotId);
  return Object.fromEntries(result.map((r) => [r.slotId, r.count]));
}
