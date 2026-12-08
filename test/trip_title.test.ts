import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travelDetailsSchema, tripRequestSchema } from '../src/services/trip_validation';

test('optional journey title is trimmed, bounded, and compatible with older clients', () => {
  const details = {transport:'Car',luggage:[]};
  assert.equal(travelDetailsSchema.parse(details).title, undefined);
  assert.equal(travelDetailsSchema.parse({...details,title:'  Slow days away  '}).title,'Slow days away');
  assert.equal(travelDetailsSchema.safeParse({...details,title:'x'.repeat(81)}).success,false);
  assert.equal(travelDetailsSchema.safeParse({...details,title:'   '}).success,false);
  const plan = tripRequestSchema.parse({destination:'Paris',purpose:'Relaxing',startDate:'2026-12-21',endDate:'2026-12-25',travelDetails:{...details,title:'Slow days away',stops:[{destination:'Paris',startDate:'2026-12-21',endDate:'2026-12-25',transport:'Car',calendarEvents:[{source:'device',start:'2026-12-21',end:'2026-12-26',allDay:true}]}]}});
  assert.equal(plan.travelDetails?.title,'Slow days away');
  assert.equal(plan.travelDetails?.stops?.[0].calendarEvents?.[0].end,'2026-12-26');
});
