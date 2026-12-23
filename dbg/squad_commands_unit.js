'use strict';
// Phase 6 tactical chat commands: /squad [squadId] <attack|hold|retreat>,
// /formation <squadId> <line|column|wedge> [spacing], /role <botId>
// <leader|follower|flanker> drive the real authoritative TacticalRuntime.
// Run: node dbg/squad_commands_unit.js
const { Room } = require('../server/room');
const commands = require('../server/commands');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
let pid = 0;
function human(room, name) {
  pid++;
  const id = 'pcmd' + String(pid).padStart(5, '0');
  const c = { id, name, color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: name, guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  room.join(c); c.sent.length = 0; return c;
}
const chats = (c) => c.sent.filter((m) => m.t === 'chat');
const lastChat = (c) => { const cs = chats(c); return cs.length ? cs[cs.length - 1].text : ''; };
const rifle = { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] };

(async () => {
  try {
    const r = new Room('squad_commands_unit'); clearInterval(r.timer);
    const c = human(r, 'Commander');
    r.enableTactics({ reactionMs: 0, aimErrorDeg: 0 });
    r.spawnBot({ id: 'bot-alpha', name: 'Alpha', teamId: 'blue', position: [0, 0, 0], loadout: rifle });
    r.spawnBot({ id: 'bot-beta', name: 'Beta', teamId: 'blue', position: [2, 0, 0], loadout: rifle });
    r.spawnBot({ id: 'bot-gamma', name: 'Gamma', teamId: 'red', position: [-2, 0, 0], loadout: rifle });
    r.registerFighter('bot-alpha', { weapon: 'rifle' }); r.registerFighter('bot-beta', { weapon: 'rifle' }); r.registerFighter('bot-gamma', { weapon: 'rifle' });
    let res = commands.handleChatCommand(r, c, '/squad hold');
    check('S1 /squad hold (no squad argument) applies the authoritative hold order to every registered fighter through room.setSquadOrder (3 fighters) and confirms with a private Dust chat message',
      res.handled && res.command === 'squad' && res.ok === true && res.order === 'hold' && res.count === 3 && r.fighterState('bot-alpha').order === 'hold' && r.fighterState('bot-beta').order === 'hold' && r.fighterState('bot-gamma').order === 'hold' && r.squadSnapshot('blue').orders.filter((o) => o.order === 'hold').length === 2 && r.squadSnapshot('red').orders.some((o) => o.workerId === 'bot-gamma' && o.order === 'hold') && /hold/i.test(lastChat(c)) && /3/.test(lastChat(c)),
      { res, chat: lastChat(c), blue: r.squadSnapshot('blue').orders, red: r.squadSnapshot('red').orders });
    c.sent.length = 0;
    res = commands.handleChatCommand(r, c, '/squad blue attack');
    check('S2 /squad blue attack updates only the blue squad (2 fighters → attack) while red stays holding; the squad board and fighter states reflect the real order change',
      res.ok === true && res.count === 2 && res.squadId === 'blue' && r.fighterState('bot-alpha').order === 'attack' && r.fighterState('bot-beta').order === 'attack' && r.fighterState('bot-gamma').order === 'hold' && r.squadSnapshot('blue').orders.every((o) => o.order === 'attack'),
      { res, alpha: r.fighterState('bot-alpha').order, beta: r.fighterState('bot-beta').order, gamma: r.fighterState('bot-gamma').order });
    res = commands.handleChatCommand(r, c, '/squad red retreat');
    check('S3 /squad red retreat sets the red fighter to retreat; /squad with an unknown squad or bad order is rejected without changing anyone',
      res.ok === true && res.count === 1 && r.fighterState('bot-gamma').order === 'retreat' && (() => { const bad = commands.handleChatCommand(r, c, '/squad nosuch attack'); const bad2 = commands.handleChatCommand(r, c, '/squad blue dance'); const bad3 = commands.handleChatCommand(r, c, '/squad'); return !bad.ok && !bad2.ok && !bad3.ok && r.fighterState('bot-alpha').order === 'attack' && r.fighterState('bot-gamma').order === 'retreat'; })(),
      { res, gamma: r.fighterState('bot-gamma').order, last: lastChat(c) });
    res = commands.handleChatCommand(r, c, '/formation blue wedge 2');
    const wedge = r.tactics.formations.get('blue');
    const badF = commands.handleChatCommand(r, c, '/formation blue blob');
    const col = commands.handleChatCommand(r, c, '/formation red column');
    check('S4 /formation blue wedge 2 sets the real opt-in squad formation (type wedge, spacing 2); default spacing is 1.8 for /formation red column; an unknown formation type is rejected',
      res.ok === true && wedge && wedge.type === 'wedge' && wedge.spacing === 2 && badF.ok === false && col.ok === true && r.tactics.formations.get('red').type === 'column' && r.tactics.formations.get('red').spacing === 1.8,
      { res, wedge, badF, col, red: r.tactics.formations.get('red') });
    res = commands.handleChatCommand(r, c, '/role bot-beta flanker');
    const flankOk = res.ok === true && r.fighterState('bot-beta').role === 'flanker';
    const promo = commands.handleChatCommand(r, c, '/role bot-beta leader');
    check('S5 /role bot-beta flanker / leader drives TacticalRuntime.assignRole: flanker set, then leader promotion demotes previous blue leader bot-alpha to follower; invalid role or unknown bot is rejected unchanged',
      flankOk && promo.ok === true && r.fighterState('bot-beta').role === 'leader' && r.fighterState('bot-alpha').role === 'follower' && commands.handleChatCommand(r, c, '/role bot-beta king').ok === false && commands.handleChatCommand(r, c, '/role nobody leader').ok === false && r.fighterState('bot-beta').role === 'leader',
      { alpha: r.fighterState('bot-alpha').role, beta: r.fighterState('bot-beta').role, flank: r.fighterState('bot-beta').role });
    const help = commands.handleChatCommand(r, c, '/help');
    check('S6 /help lists the new tactical commands (/squad, /formation, /role) in the private help message',
      help.ok === true && /\/squad /.test(help.message) && /\/formation /.test(help.message) && /\/role /.test(help.message) && /attack\|hold\|retreat/.test(help.message), { help: help.message });
    const r2 = new Room('squad_commands_off'); clearInterval(r2.timer); const c2 = human(r2, 'Plain');
    const off1 = commands.handleChatCommand(r2, c2, '/squad hold');
    const off2 = commands.handleChatCommand(r2, c2, '/formation blue line');
    const off3 = commands.handleChatCommand(r2, c2, '/role bot-x leader');
    check('S7 tactical chat commands are refused cleanly when the room has not enabled tactics: ok false and a private explanation — no fighter/runtime state is created',
      off1.ok === false && off2.ok === false && off3.ok === false && !r2.tactics && /not enabled/i.test(lastChat(c2)), { off1, off2, off3, chat: lastChat(c2) });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
