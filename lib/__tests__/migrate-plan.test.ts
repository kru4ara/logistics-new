import { describe, it, expect } from 'vitest';
// @ts-expect-error — .mjs без типов
import { planMigrations, versionOf, checksum } from '../../scripts/migrate-plan.mjs';

const f = (version: string, sum = `sum-${version}`) => ({ version, checksum: sum });
const files = [f('00000000_000_baseline'), f('20261114_020_a'), f('20261114_021_b'), f('20261114_022_c')];
const applied = (...vs: string[]) => new Map(vs.map((v) => [v, `sum-${v}`]));

describe('planMigrations', () => {
  it('новая пустая база — все миграции по порядку', () => {
    const p = planMigrations([...files].reverse(), new Map(), { hasAppTables: false });
    expect(p.pending.map((x: { version: string }) => x.version)).toEqual(files.map((x) => x.version));
  });

  it('база с таблицами, но без журнала (прод) — отказ с подсказкой --adopt-through', () => {
    const p = planMigrations(files, new Map(), { hasAppTables: true });
    expect(p.error).toMatch(/--adopt-through/);
  });

  it('--adopt-through отмечает по указанную версию включительно, ничего не выполняя', () => {
    const p = planMigrations(files, new Map(), { hasAppTables: true, adoptThrough: '20261114_021_b' });
    expect(p.adopt.map((x: { version: string }) => x.version)).toEqual(['00000000_000_baseline', '20261114_020_a', '20261114_021_b']);
    expect(p.pending).toEqual([]);
  });

  it('--adopt-through с несуществующей версией — ошибка, а не «отметить всё»', () => {
    expect(planMigrations(files, new Map(), { hasAppTables: true, adoptThrough: '20261114_099_x' }).error).toMatch(/Нет миграции/);
  });

  it('после adopt — только новые', () => {
    const p = planMigrations(files, applied('00000000_000_baseline', '20261114_020_a', '20261114_021_b'), { hasAppTables: true });
    expect(p.pending.map((x: { version: string }) => x.version)).toEqual(['20261114_022_c']);
  });

  it('всё применено — пусто', () => {
    const p = planMigrations(files, applied(...files.map((x) => x.version)), { hasAppTables: true });
    expect(p.pending).toEqual([]);
  });

  it('предупреждения: файл изменён после применения, файла нет, миграция «в середину»', () => {
    const led = applied('00000000_000_baseline', '20261114_021_b', '20261114_009_gone');
    led.set('00000000_000_baseline', 'другая-сумма');
    const p = planMigrations(files, led, { hasAppTables: true });
    expect(p.changed).toEqual(['00000000_000_baseline']);
    expect(p.unknown).toEqual(['20261114_009_gone']);
    expect(p.outOfOrder).toEqual(['20261114_020_a']);
  });
});

describe('versionOf / checksum', () => {
  it('версия — имя файла без .sql', () => {
    expect(versionOf('20261114_022_company_settings.sql')).toBe('20261114_022_company_settings');
  });
  it('контрольная сумма не зависит от CRLF (правка файла в Windows)', () => {
    expect(checksum('a\r\nb')).toBe(checksum('a\nb'));
    expect(checksum('a')).not.toBe(checksum('b'));
  });
});

import { explainDbUrl } from '../../scripts/migrate-plan.mjs';

describe('строка подключения: понятная причина без пароля', () => {
  const ok = 'postgresql://postgres.abc:Secret123@aws-0-eu-west-1.pooler.supabase.com:5432/postgres';
  it('правильная', () => expect(explainDbUrl(ok)).toBeNull());
  it('частые ошибки', () => {
    expect(explainDbUrl('<Session_pooler>')).toMatch(/postgresql/);
    expect(explainDbUrl('postgresql://postgres.abc:[YOUR-PASSWORD]@h:5432/postgres')).toMatch(/квадратные/);
    expect(explainDbUrl('postgresql://postgres.abc:<pass>@h:5432/postgres')).toMatch(/угловые/);
    expect(explainDbUrl(` ${ok}`)).toMatch(/пробел/);
    expect(explainDbUrl('postgresql://postgres.abc:Secret123@aws-…pooler.supabase.com:5432/postgres')).toMatch(/многоточие/);
    expect(explainDbUrl('postgresql://postgres.abc:p@ss@h:5432/postgres')).toMatch(/«@»/);
    expect(explainDbUrl('postgresql://postgres.abc:p#ss@h:5432/postgres')).toMatch(/\/ \? #/);
    for (const u of ['postgresql://postgres.abc:p#ss@h:5432/postgres']) expect(explainDbUrl(u)).not.toContain('p#ss');
  });
});

describe('parseTenants — список баз из TENANTS_JSON, как его обычно вставляют', async () => {
  // @ts-expect-error — .mjs без типов
  const { parseTenants } = await import('../../scripts/migrate-plan.mjs');
  const u = 'postgresql://u:p@h:5432/d';
  const u2 = 'postgresql://x:y@h2:6543/d';
  const urls = (v: string) => parseTenants(v).map((t: { url: string }) => t.url);

  it('основной вид — список объектов', () => {
    expect(parseTenants(JSON.stringify([{ name: 'a', url: u }, { name: 'b', url: u2 }]))).toEqual([{ name: 'a', url: u }, { name: 'b', url: u2 }]);
  });
  it('одна база без скобок, обёртка tenants, словарь имя → строка', () => {
    expect(urls(JSON.stringify({ name: 'a', url: u }))).toEqual([u]);
    expect(urls(JSON.stringify({ tenants: [{ name: 'a', url: u }] }))).toEqual([u]);
    expect(parseTenants(JSON.stringify({ prod: u, demo: u2 }))).toEqual([{ name: 'prod', url: u }, { name: 'demo', url: u2 }]);
  });
  it('JSON в кавычках, строки подключения подряд, пробелы вокруг', () => {
    expect(urls(JSON.stringify(JSON.stringify([{ name: 'a', url: u }])))).toEqual([u]);
    expect(urls(`${u}\n${u2}`)).toEqual([u, u2]);
    expect(urls(`  [{"name":"a","url":" ${u} "}]\n`)).toEqual([u]);
  });
  it('мусор — понятная ошибка без значения секрета', () => {
    expect(() => parseTenants('{oops postgresql://secret')).toThrow(/не JSON/);
    expect(() => parseTenants('{oops postgresql://secret')).not.toThrow(/secret/);
    expect(() => parseTenants('[]')).toThrow(/пуст или не список/);
  });
});

describe('connectHint — подсказка к ошибке подключения', async () => {
  // @ts-expect-error — .mjs без типов
  const { connectHint } = await import('../../scripts/migrate-plan.mjs');
  it('неверный пароль, пользователь пулера, IPv6-адрес; прочее — без подсказки', () => {
    expect(connectHint({ code: '28P01', message: 'password authentication failed for user "postgres"' })).toMatch(/Reset database password/);
    expect(connectHint({ message: 'Tenant or user not found' })).toMatch(/postgres\.<ref/);
    expect(connectHint({ code: 'ENETUNREACH', message: 'connect ENETUNREACH 2a05:…' })).toMatch(/Session pooler/);
    expect(connectHint({ message: 'syntax error' })).toBeNull();
  });
});
