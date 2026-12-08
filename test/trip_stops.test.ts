import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateTripStops,assignTripStops,tripStopForDate,tripRequestSchema} from '../src/services/trip_validation';
const stops=[{destination:'Atlanta',startDate:'2026-12-10',endDate:'2026-12-12',transport:'Car' as const},{destination:'Nashville',startDate:'2026-12-12',endDate:'2026-12-15',transport:'Flying' as const},{destination:'Atlanta',startDate:'2026-12-16',endDate:'2026-12-17',transport:'Train' as const}];
test('mixed transport and repeated destinations cover one continuous journey',()=>{
 const route=validateTripStops(stops,'2026-12-10','2026-12-17');
 assert.equal(route.length,3);assert.equal(tripStopForDate(route,'2026-12-12')?.destination,'Nashville');
 const plan=assignTripStops({packingList:['shirt'],dailyOutfits:Array.from({length:8},(_,i)=>({day:i+1,outfit:{itemIds:['shirt']}}))},route,'2026-12-10');
 assert.equal(plan.dailyOutfits.length,8);assert.equal(plan.dailyOutfits[2].stopIndex,1);assert.equal(plan.dailyOutfits[7].stopIndex,2);assert.deepEqual(plan.packingList,['shirt']);
});
test('reject gaps, overlapping stays, reversed dates, invalid dates and uncovered trip endpoints',()=>{
 for(const change of [{startDate:'2026-12-14'},{startDate:'2026-12-11'},{endDate:'2026-12-09'},{startDate:'2026-02-30'}])
 assert.throws(()=>validateTripStops([stops[0],{...stops[1],...change},stops[2]],'2026-12-10','2026-12-17'));
 assert.throws(()=>validateTripStops(stops,'2026-12-09','2026-12-17'));
 assert.throws(()=>validateTripStops(stops,'2026-12-10','2026-12-18'));
});
test('old trips remain valid and route length and transport are validated',()=>{
 const old={destination:'Atlanta',startDate:'2026-12-10',endDate:'2026-12-17',purpose:'Exploring'};
 assert.equal(tripRequestSchema.safeParse(old).success,true);
 assert.deepEqual(validateTripStops(undefined,old.startDate,old.endDate),[]);
 const request={...old,travelDetails:{transport:'Car',luggage:[],stops}};
 assert.equal(tripRequestSchema.safeParse(request).success,true);
 assert.equal(tripRequestSchema.safeParse({...request,travelDetails:{...request.travelDetails,stops:Array(11).fill(stops[0])}}).success,false);
 assert.equal(tripRequestSchema.safeParse({...request,travelDetails:{...request.travelDetails,stops:[stops[0],{...stops[1],transport:'Teleport'}]}}).success,false);
});

test('calendar timing metadata is bounded and validated',()=>{
 const request={destination:'Atlanta',startDate:'2026-12-10',endDate:'2026-12-10',purpose:'Exploring',travelDetails:{transport:'Flying',luggage:[],stops:[{destination:'Atlanta',startDate:'2026-12-10',endDate:'2026-12-10',transport:'Flying',calendarEvents:[{source:'google',start:'2026-12-10T08:00:00-06:00',end:'2026-12-10T10:00:00-05:00',allDay:false}]}]}};
 assert.equal(tripRequestSchema.safeParse(request).success,true);
 const stop=request.travelDetails.stops[0];
 assert.equal(tripRequestSchema.safeParse({...request,travelDetails:{...request.travelDetails,stops:[{...stop,calendarEvents:[{...stop.calendarEvents[0],end:'bad'}]}]}}).success,false);
 assert.equal(tripRequestSchema.safeParse({...request,travelDetails:{...request.travelDetails,stops:[{...stop,calendarEvents:Array(21).fill(stop.calendarEvents[0])}]}}).success,false);
});
