export type PlayerComparisonScope = {period:string;format:string};
type ScopeFilters = PlayerComparisonScope & {period_label?:string;seasons?:Array<{key:string;label:string}>};
const key=(viewerId:string)=>`community-metric-intent:${viewerId}`;
const supported=(period:string)=>Boolean(period&&period!=='season'&&period!=='recent10');
/** The two players must use the same calendar scope, never their independent last ten games. */
export function comparisonScope(filters:ScopeFilters):PlayerComparisonScope|null {
  if(filters.period==='recent10')return null;
  if(filters.period==='season'){
    const matching=(filters.seasons||[]).filter(s=>s.label===filters.period_label&&supported(s.key));
    return matching.length===1?{period:matching[0].key,format:filters.format}:null;
  }
  return supported(filters.period)?{period:filters.period,format:filters.format}:null;
}
export function rememberPlayerComparison(viewerId:string,scope:PlayerComparisonScope){
  if(!viewerId||!supported(scope.period)||!scope.format)return;
  try{sessionStorage.setItem(key(viewerId),JSON.stringify({...scope,viewerId,expiresAt:Date.now()+60_000}));}catch{}
}
export function readPlayerComparison(viewerId:string|undefined):PlayerComparisonScope|null{
  if(!viewerId)return null;
  try{const item=JSON.parse(sessionStorage.getItem(key(viewerId))||'null');
    return item?.viewerId===viewerId&&item.expiresAt>Date.now()&&typeof item.period==='string'&&supported(item.period)&&typeof item.format==='string'&&item.format?{period:item.period,format:item.format}:null;
  }catch{return null;}
}
export function clearPlayerComparison(viewerId:string|undefined){if(viewerId)try{sessionStorage.removeItem(key(viewerId));}catch{}}
