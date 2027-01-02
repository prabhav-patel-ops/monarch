import assert from "node:assert/strict";
import {pushSchedules,deadlineReminders} from "../src/pushClient.js";
const reminders=[
  {id:"test",title:"private name",body:"private description",on:true,time:"07:30",weekdays:[1,3]},
  {id:"test2",title:"private data",on:true,time:"07:30",weekdays:[2,3]},
  {on:false,time:"06:00"},
  {on:true,time:"09:00",rrule:"FREQ=MONTHLY"},
  {on:true,time:"invalid"},
];
assert.deepEqual(pushSchedules(reminders),[{minute:450,weekdays:[1,2,3]}]);
assert.deepEqual(pushSchedules([],true).map(x=>x.minute),[495,1305]);
assert.ok(deadlineReminders.every(r=>r.on));
assert.throws(()=>pushSchedules(Array.from({length:21},(_,i)=>({on:true,time:"00:"+String(i).padStart(2,"0")}))));
console.log("Push schedule metadata and private-field filtering passed.");
