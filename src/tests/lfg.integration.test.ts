import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabaseConnection, type DatabaseWrapper } from '../db/index.ts';
import { generatePlayerSessionToken } from '../server/auth.ts';
import playerLfgRoutes from '../server/routes/playerLfgRoutes.ts';
import { saveInvitePreferences } from '../server/services/playerInvitePreferencesService.ts';

let db:DatabaseWrapper;
const appFor=()=>{const app=express();app.use(express.json());app.use((req,_res,next)=>{const id=String(req.header('x-test-player')||'');req.cookies=id?{player_token:generatePlayerSessionToken(id)}:{};req.db=db;next();});app.use('/api/player',playerLfgRoutes);return app;};
const api=(id:string)=>({get:()=>request(appFor()).get('/api/player/lfg').set('x-test-player',id),status:(active:boolean,tags:string[]=[],format='any',note='')=>request(appFor()).put('/api/player/lfg/status').set('x-test-player',id).send({active,tags,format,note}),create:(tag='poker',format='online')=>request(appFor()).post('/api/player/lfg/companies').set('x-test-player',id).send({tag,format}),invite:(group:string,target:string)=>request(appFor()).post(`/api/player/lfg/companies/${group}/invite`).set('x-test-player',id).send({player_id:target}),respond:(group:string,action:string)=>request(appFor()).post(`/api/player/lfg/companies/${group}/respond`).set('x-test-player',id).send({action})});

beforeEach(async()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));db=createDatabaseConnection(':memory:');const now=new Date().toISOString();for(const id of ['one','two','three','four'])await db.run('INSERT INTO players (id,nickname,created_at,updated_at) VALUES (?,?,?,?)',[id,`Тест ${id}`,now,now]);});
afterEach(()=>{vi.useRealTimers();db.sqlite.close();});

describe('today search for company (player session, synthetic DB)',()=>{
 it('defaults off; exposes only explicitly opted-in status with no linked contacts',async()=>{
   const a=api('one'),b=api('two');expect((await a.get()).body).toMatchObject({self:{active:false},candidates:[]});
   expect((await b.status(true,['poker'],'online','  После 20:00  ')).status).toBe(200);
   const snapshot=(await a.get()).body;expect(snapshot.candidates).toEqual([{player_id:'two',nickname:'Тест two',active:true,tags:['poker'],format:'online',note:'После 20:00'}]);
   await b.status(false);expect((await a.get()).body.candidates).toEqual([]);
 });
 it('midnight Moscow expires status, group and pending invite without carrying them tomorrow',async()=>{
   const a=api('one'),b=api('two');await a.status(true,['poker'],'online');await b.status(true,['poker'],'online');
   const group=(await a.create()).body.companies[0].id;expect((await a.invite(group,'two')).status).toBe(200);expect((await b.get()).body.invitations).toHaveLength(1);
   vi.setSystemTime(new Date('2026-12-30T21:00:00Z'));const after=(await b.get()).body;expect(after.day).toBe('2026-12-31');expect(after.self.active).toBe(false);expect(after.candidates).toEqual([]);expect(after.invitations).toEqual([]);expect((await b.respond(group,'accept')).status).toBe(404);
 });
 it('deduplicates creating a company and invitations, matches selected interest and compatible format, accepts/declines once',async()=>{
   const a=api('one'),b=api('two'),c=api('three'),d=api('four');await a.status(true,['poker'],'any');await b.status(true,['poker'],'online');await c.status(true,['poker'],'offline');await d.status(true,['mafia'],'online');
   const first=await a.create();expect(first.status).toBe(200);const group=first.body.companies[0].id;expect((await a.create()).body.companies.map((g:any)=>g.id)).toEqual([group]);
   expect((await a.invite(group,'three')).status).toBe(409);expect((await a.invite(group,'four')).status).toBe(409);
   expect((await a.invite(group,'two')).status).toBe(200);expect((await a.invite(group,'two')).status).toBe(200);expect((await b.get()).body.invitations).toHaveLength(1);
   expect((await b.respond(group,'accept')).status).toBe(200);expect((await b.respond(group,'accept')).body.companies).toHaveLength(1);
   expect((await a.get()).body.companies[0].invites).toEqual([{player_id:'two',nickname:'Тест two',state:'accepted'}]);
   expect((await c.get()).body.companies).toEqual([]);expect((await c.respond(group,'close')).status).toBe(403);
   await b.respond(group,'leave');expect((await b.get()).body.companies).toEqual([]);expect((await a.invite(group,'two')).body.companies[0].invites[0].state).toBe('left');
 });
 it('decline is explicit and opt-out invalidates pending/owned companies',async()=>{
   const a=api('one'),b=api('two');await a.status(true,['poker'],'any');await b.status(true,['poker'],'any');const g=(await a.create()).body.companies[0].id;
   await a.invite(g,'two');expect((await b.respond(g,'decline')).status).toBe(200);expect((await a.invite(g,'two')).body.companies[0].invites[0].state).toBe('declined');expect((await b.get()).body.invitations).toEqual([]);
   const g2=(await a.create('poker','offline')).body.companies.find((g:any)=>g.format==='offline').id;await a.invite(g2,'two');await b.status(false);expect((await b.get()).body.invitations).toEqual([]);expect((await b.respond(g2,'accept')).status).toBe(409);
   await a.status(false);expect((await a.get()).body.companies).toEqual([]);
 });
 it('respects session, blocked lifecycle and existing poker opt-out',async()=>{
   expect((await request(appFor()).get('/api/player/lfg')).status).toBe(401);
   const a=api('one'),b=api('two');await a.status(true,['poker'],'online');await b.status(true,['poker'],'online');const g=(await a.create()).body.companies[0].id;
   await saveInvitePreferences(db,'two',{blockedKinds:['POKER']});expect((await a.invite(g,'two')).status).toBe(409);expect((await a.get()).body.candidates[0].tags).toEqual([]);
   await db.run("UPDATE players SET contact_status='blocked' WHERE id='two'");expect((await a.get()).body.candidates).toEqual([]);expect((await b.get()).status).toBe(403);expect((await b.status(true,['poker'],'online')).status).toBe(403);
 });
 it('validates writes and treats new groups as company, never an evening or payment',async()=>{
   const a=api('one');expect((await a.create()).status).toBe(409);expect((await a.status(true,['unsupported'],'online')).status).toBe(400);expect((await a.status(true,['poker'],'invalid')).status).toBe(400);
   await a.status(true,['poker'],'online');expect((await a.create()).status).toBe(200);
   expect((await db.get<any>('SELECT COUNT(*) AS n FROM game_evenings'))?.n).toBe(0);expect((await db.get<any>('SELECT COUNT(*) AS n FROM games'))?.n).toBe(0);
 });
});
