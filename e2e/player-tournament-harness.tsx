import {createRoot} from 'react-dom/client';
import './appStyles.ts';
import PlayerTournamentView from '../src/components/player/PlayerTournamentView.tsx';
import {TournamentSeatMessagesCard} from '../src/components/crm/tournaments/TournamentSeatMessagesCard.tsx';
import {AppConfirmHost} from '../src/components/ui/AppConfirmHost.tsx';
import {TournamentOfficialResults} from '../src/components/crm/tournaments/TournamentOfficialResults.tsx';
import {TournamentDetailView} from '../src/components/crm/tournaments/TournamentDetailView.tsx';

// Tournament preview (owner, 2026-11-18): ?mode=games-open|games-hidden|results-hidden for the player, seating-choice for the CRM card.
const mode=new URLSearchParams(location.search).get('mode')||'games-open';
const hidden=mode.includes('hidden');
const names=['Богданчик','Очень длинный никнейм игрока клуба','Серый','Millourt','Насон','Знак','Кавасаки','Точка','Аня','Боря'];
const roles=['mafia','citizen','sheriff','don','citizen','citizen','mafia','citizen','citizen','citizen'];
const game=(n:number,status:string)=>({game_number:n,status,winner_team:status==='completed'?'red':null,judge:'Судья с длинным ником',
 seats:names.map((nickname,i)=>({seat:i+1,nickname,role:status==='completed'?roles[(i+n)%10]:null,is_me:i===1,additional:status!=='completed'?null:hidden&&i!==1?null:[0.5,-0.3,0,1.25,0.2,-1,0.4,0,0.1,0.75][(i+n)%10]}))});
const data={tournament:{id:'t',title:'Кубок клуба',date:'2026-11-20T16:00:00Z',venue:'Бар',stage:null,phase:'live',judge:'Судья',organizer:null,entry_fee_rub:0,prize_fund_rub:0,games_planned:10,games_completed:2},
 registration:{capacity:10,confirmed_count:10,reserve_count:0,open:false,mine:null,participated:true},
 roster:names.map((nickname,i)=>({number:i+1,nickname,is_me:i===1})),
 games:[game(1,'completed'),game(2,'completed'),game(3,'active')],table_hidden:hidden,provisional:true,
 standings:hidden?null:names.map((nickname,i)=>({place:i+1,nickname,is_me:i===1,games_played:2,wins:1,total_points:2-i*0.1,additional_total:1-i*0.1})),nominations:hidden?null:[]};
const organizerTournament={id:'t',title:'Gun Town Cup 5',date:'2026-11-29T08:00:00Z',venue:'Калуга',status:'draft',tournament_evening_flow:1,organizer_player_id:'owner',judge_player_id:'judge',participants:names.map((name,index)=>({id:`p${index}`,participant_number:index+1,display_name:name})),games:[],start_readiness:{ready:false,errors:['Необходимо 10 игр (найдено: 0)']}};
globalThis.fetch=async(input,init)=>{
 const url=String(input);
 const body=mode==='delete'?(init?.method==='DELETE'?{success:true}:url.includes('/api/players')?[]:{...organizerTournament,title:'mistake-demo',status:'active'}):mode==='official-results'?(url.endsWith('/final-readiness')?{ready:true}:url.endsWith('/standings')?{standings:[]}:url.endsWith('/final-resolutions')?{resolutions:[]}:url.endsWith('/publish')?{success:true}:{...organizerTournament,status:'completed'}):mode!=='public-link'?data:url.endsWith('/public-link')?{path:'/tournaments/results/permanent-tournament-link'}:url.includes('/api/players')?[]:organizerTournament;
 return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
};
try{sessionStorage.setItem('player-tournament:t:section',mode.startsWith('results')?'results':'games');}catch{/* preview */}
const root=createRoot(document.getElementById('root')!);
if(mode==='official-results'){
 root.render(<div className="mx-auto max-w-3xl p-3"><AppConfirmHost/><TournamentOfficialResults tournamentId="t" refreshTrigger={0} onResolve={()=>undefined}/></div>);
}else if(mode==='delete'){
 root.render(<div className="mx-auto max-w-3xl p-3"><TournamentDetailView tournamentId="t" onBack={()=>root.render(<div role="status">Турнир удалён</div>)}/></div>);
}else if(mode==='public-link'){
 root.render(<div className="mx-auto max-w-3xl p-3"><TournamentDetailView tournamentId="t" onBack={()=>undefined}/></div>);
}else if(mode.startsWith('seating-')){
 root.render(<div style={{padding:16,maxWidth:480}}><AppConfirmHost/><TournamentSeatMessagesCard tournamentId="t" status={mode==='seating-active'?'active':'draft'} games={mode==='seating-empty'?[]:Array.from({length:10},(_,index)=>({status:mode==='seating-active'&&index<2?(index===0?'completed':'active'):'planned'}))}/></div>);
 if(mode==='seating-choice') setTimeout(()=>(document.querySelector('[data-testid="tournament-seating-regenerate"]') as HTMLButtonElement|null)?.click(),300);
}else root.render(<PlayerTournamentView tournamentId="t" onBack={()=>undefined}/>);
