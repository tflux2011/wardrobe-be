import { z } from 'zod';

export const travelDetailsSchema=z.object({title:z.string().trim().min(1).max(80).optional(),transport:z.enum(['Not decided','Flying','Train','Car','Bus','Other']),maxPieces:z.number().int().min(5).max(60).optional(),luggage:z.array(z.enum(['Personal item','Carry-on','Checked suitcase','Backpack','Weekend bag'])).max(5)});

export const calendarTimingSchema=z.object({
  source:z.enum(['google','device']),start:z.string().min(10).max(80),end:z.string().min(10).max(80),
  allDay:z.boolean(),startTimeZone:z.string().max(100).optional(),endTimeZone:z.string().max(100).optional(),
}).refine(v=>{
  const pattern=v.allDay?/^\d{4}-\d{2}-\d{2}$/:/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
  return pattern.test(v.start)&&pattern.test(v.end)&&Number.isFinite(Date.parse(v.start))&&Number.isFinite(Date.parse(v.end))&&Date.parse(v.end)>=Date.parse(v.start);
},'Choose valid calendar event times.');

export const tripStopSchema = z.object({
  destination: z.string().trim().min(2).max(200),
  startDate: z.string().max(40), endDate: z.string().max(40),
  transport: travelDetailsSchema.shape.transport,
  calendarEvents:z.array(calendarTimingSchema).max(20).optional(),
  purpose: z.enum(["Exploring","Work","Celebration","Relaxing","Visiting friends & family","An adventure","Travel"]).optional(),
});
export type TripStop = z.infer<typeof tripStopSchema>;

export const tripRequestSchema = z.object({
  travelDetails: travelDetailsSchema.extend({stops: z.array(tripStopSchema).min(1).max(10).optional()}).optional(),
  destination: z.string().trim().min(2).max(200),
  homeCity: z.string().trim().max(200).optional(),
  purpose: z.string().trim().min(1).max(500),
  startDate: z.string().max(40), endDate: z.string().max(40),
  styleProfile: z.record(z.string(),z.unknown()).nullable().optional(),
});

export function tripDateRange(start: string, end: string) {
  const parse = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(value);
    if (!match) throw new Error('Choose valid travel dates.');
    const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
    if (date.toISOString().slice(0, 10) !== match[0].slice(0, 10)) throw new Error('Choose valid travel dates.');
    return date;
  };
  const startDate = parse(start), endDate = parse(end);
  const days = Math.round((endDate.getTime()-startDate.getTime())/86400000)+1;
  if (days < 1 || days > 30) throw new Error('Choose a trip between 1 and 30 days.');
  return { startDate, endDate, days };
}

const generatedPlanSchema = z.object({
  packingList: z.array(z.string()),
  dailyOutfits: z.array(z.object({day: z.number().int().positive(), outfit: z.object({
    name: z.string().min(1), itemIds: z.array(z.string()).min(1), rationale: z.string(),
  }).passthrough()}).passthrough()),
  suggestedAdditions: z.array(z.object({name: z.string(), category: z.string(), reason: z.string()}).passthrough()).default([]),
});

export function validateTripPlan(value: unknown, ownedIds: string[], days: number, maxPieces?:number) {
  const plan = generatedPlanSchema.parse(value);
  const owned = new Set(ownedIds);
  const daily = [...plan.dailyOutfits].sort((a,b)=>a.day-b.day);
  if (daily.length !== days || daily.some((entry,index)=>entry.day!==index+1)) throw new Error('The trip planner did not return an outfit for every day.');
  const used = daily.flatMap(entry=>entry.outfit.itemIds);
  for(const idea of plan.suggestedAdditions){if(Array.isArray(idea.pairWithItemIds))idea.pairWithItemIds=idea.pairWithItemIds.filter((id:unknown)=>typeof id==='string'&&owned.has(id)).slice(0,3);}
  if ([...plan.packingList, ...used].some(id=>!owned.has(id))) throw new Error('The trip planner referenced clothing outside your closet.');
  const count=new Set([...plan.packingList,...used]).size;
  if(maxPieces && count>maxPieces)throw new Error(`The plan needs more than your ${maxPieces}-piece packing target. Try a higher target or fewer days.`);
  return {...plan, dailyOutfits: daily, packingList: [...new Set([...plan.packingList, ...used])]};
}

/** Arrival days belong to the arriving stop, so transfer dates are never duplicated. */
export function validateTripStops(stops: TripStop[] | undefined, start: string, end: string) {
  if (!stops?.length) return [];
  const range = tripDateRange(start, end);
  const normalized = stops.map(stop => {
    const dates = tripDateRange(stop.startDate, stop.endDate);
    return {...stop, startDate: dates.startDate.toISOString().slice(0,10), endDate: dates.endDate.toISOString().slice(0,10)};
  });
  if (normalized[0].startDate !== range.startDate.toISOString().slice(0,10) ||
      normalized[normalized.length-1].endDate !== range.endDate.toISOString().slice(0,10))
    throw new Error('Your stops must cover the full journey, from leaving to returning.');
  for (let index=1; index<normalized.length; index++) {
    const previous=normalized[index-1], current=normalized[index];
    const gap=(Date.parse(current.startDate)-Date.parse(previous.endDate))/86400000;
    if (current.startDate < previous.startDate || gap < 0 || gap > 1)
      throw new Error('Keep stops in date order, without gaps or overlapping stays. A shared transfer day is fine.');
  }
  return normalized;
}

export function tripStopForDate(stops: TripStop[], date: string) {
  return [...stops].reverse().find(stop => stop.startDate.slice(0,10) <= date.slice(0,10) && stop.endDate.slice(0,10) >= date.slice(0,10));
}

export function assignTripStops<T extends {dailyOutfits: {day: number; [key:string]: unknown}[]}>(plan: T, stops: TripStop[], start: string) {
  if (!stops.length) return plan;
  return {...plan, dailyOutfits: plan.dailyOutfits.map(day => {
    const date = new Date(start); date.setUTCDate(date.getUTCDate()+day.day-1);
    const dateKey=date.toISOString().slice(0,10), stop=tripStopForDate(stops,dateKey)!;
    return {...day, date: dateKey, destination: stop.destination, stopIndex: stops.indexOf(stop), transport: stop.transport, stopPurpose: stop.purpose};
  })};
}
