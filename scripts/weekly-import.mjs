import {createHash,timingSafeEqual} from 'node:crypto';
import {week, plan, screen} from './project-discovery.mjs';

export function weeklyImport({pool, targetScope, onCommit}) {
  return async (req,res) => {
    const secret = process.env.PROJECT_IMPORT_TOKEN;
    const digest = s => createHash('sha256').update(s).digest();
    if (!secret || !timingSafeEqual(digest(req.get('authorization') || ''),digest('Bearer '+secret)))
      return res.sendStatus(401);
    const scope = targetScope();
    if (!scope || scope === 'default' || !process.env.DATABASE_URL) return res.status(503).json({error:'수집 대상 계정 설정 확인 필요'});
    const input = req.body?.rows;
    const period = week();
    if (!Array.isArray(input) || input.length > 2000) return res.sendStatus(400);
    const rows = [], results = [];
    for (const r of input) {
      const sources = new Set([r?.url,...Object.values(r?.parties || {}).map(p=>p?.url)]);
      const row = screen(r,sources,period);
      if (!row) continue;
      if (row.action) results.push(row);
      else rows.push(row);
    }
    const apply = process.env.PROJECT_IMPORT_MODE === 'apply';
    let conn;
    try {
      conn = await pool.connect();
      await conn.query('BEGIN');
      if (apply) await conn.query('LOCK TABLE scoped_items IN SHARE ROW EXCLUSIVE MODE');
      const {rows: records} = await conn.query("SELECT data FROM scoped_items WHERE scope_id=$1 AND collection='projects'",[scope]);
      const projects = records.map(r=>r.data);
      const changes = new Map();
      rows.sort((a,b) => a.date.localeCompare(b.date));
      for (const row of rows) {
        const {action,reason,project,changes:fields} = plan(projects,row,period.end);
        results.push({name:project?.name || row.name,address:project?.siteLocation || row.address,
          stage:row.stage,date:row.date,url:row.url,action,reason,fields});
        if (!project) continue;
        const idx = projects.findIndex(p=>p.id === project.id);
        if (idx < 0) projects.push(project);
        else projects[idx] = project;
        changes.set(project.id,project);
      }
      if (apply) for (const p of changes.values()) {
        await conn.query("INSERT INTO scoped_items(scope_id,collection,doc_id,data) VALUES($1,'projects',$2,$3) ON CONFLICT(scope_id,collection,doc_id) DO UPDATE SET data=EXCLUDED.data,updated_at=now()",[scope,p.id,p]);
      }
      if (apply && changes.size) {
        // Keep the same account-level project mirror as neonStore.setScopedDoc.
        await conn.query("UPDATE app_users SET data=jsonb_set(data,'{projects}',$2::jsonb,true),updated_at=now() WHERE id=$1",
          [scope,JSON.stringify(projects)]);
      }
      await conn.query('COMMIT');
      if (apply) onCommit(scope,changes);
      res.json({mode:apply?'apply':'preview',period,results});
    } catch (err) {
      if (conn) await conn.query('ROLLBACK').catch(()=>{});
      console.error('주간 프로젝트 수집 실패',err);
      res.sendStatus(500);
    } finally { conn?.release(); }
  };
}
