import { Game } from "/game.js";
const el=(query)=>document.querySelector(query)
const log=el("article")
const input=el("form input")
let game
function add(line,mine=false){
 const p=document.createElement("p")
 p.textContent=line
 if(mine)p.className="mine"
 log.append(p)
 log.scrollTop=log.scrollHeight
}
function reset(direct){
 game=new Game()
 log.replaceChildren()
 input.value=""
 add(direct?game.start():game.last)
}
reset(false)
el("#reset").onclick=()=>reset(false)
el("#start").onclick=()=>reset(true)
async function turn(text){
 if(game.phase==="end")return
 add(text,true)
 input.value=""
 const line=await game.turn(text)
 add(line||"Line closed. Tap Play 101 to start again.")
}
el("form").onsubmit=e=>{e.preventDefault();turn(input.value)}
for(const button of document.querySelectorAll("nav button"))button.onclick=()=>turn(button.textContent)
if(el("#auth")){
 const status=el("#status")
 const select=el("select")
 async function request(path,body){
 const response=await fetch(path,{method:"POST",headers:{Authorization:"Bearer "+el("#auth").value,"Content-Type":"application/json"},body:JSON.stringify(body)})
 if(!response.ok)throw Error("Unavailable")
 return response.json()
 }
 el("#login").onclick=async()=>{
 el("#panel").hidden=true
 try{
 const data=await request("/admin",{})
 select.replaceChildren(...data.destinations.map((n,i)=>new Option(n,i)))
 el("#dial").href="tel:"+data.from
 status.textContent="Reserved today "+data.reserved.minutes+" min · Month $"+(data.reserved.cents/100).toFixed(2)+" estimated"
 el("#panel").hidden=false
 }catch{status.textContent="Phone tests disabled or sign-in failed."}
 }
 el("#call").onclick=async()=>{
 if(!confirm("Place one paid Mindreader call to "+select.selectedOptions[0].text+" now?"))return
 el("#call").disabled=true
 try{await request("/call",{confirm:true,index:Number(select.value),extension:"101"});status.textContent="Call requested."}
 catch{status.textContent="Call not confirmed. Check limits and Twilio before retrying."}
 finally{el("#call").disabled=false}
 }
}
