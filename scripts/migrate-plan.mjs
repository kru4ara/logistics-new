// Чистая логика раскатки миграций — без базы, для юнит-тестов.
// Используется scripts/migrate.mjs.
import { createHash } from 'node:crypto';

/** Версия = имя файла без .sql: «20261114_022_company_settings». */
export function versionOf(filename) {
  return filename.replace(/\.sql$/, '');
}

export function checksum(sql) {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

/**
 * Что делать с базой.
 * @param files   [{ version, checksum }] — файлы из supabase/migrations, по порядку
 * @param applied Map<version, checksum> — журнал schema_migrations
 * @param opts    { hasAppTables: есть ли в базе таблицы приложения,
 *                  adoptThrough?: версия — отметить по неё включительно как применённые }
 */
export function planMigrations(files, applied, opts) {
  const sorted = [...files].sort((a, b) => a.version.localeCompare(b.version));
  const known = new Set(sorted.map((f) => f.version));

  if (opts.adoptThrough) {
    if (!known.has(opts.adoptThrough)) {
      return { error: `Нет миграции ${opts.adoptThrough}. Есть: ${sorted.at(-1)?.version ?? '—'} и раньше` };
    }
    const adopt = sorted.filter((f) => f.version <= opts.adoptThrough && !applied.has(f.version));
    return { adopt, pending: [], changed: [], unknown: [] };
  }

  // База с данными, но без журнала: миграции применялись руками.
  // Применять всё с нуля нельзя — нужно один раз отметить, что уже есть.
  if (applied.size === 0 && opts.hasAppTables) {
    return {
      error:
        'В базе уже есть таблицы приложения, а журнал миграций пуст: миграции применялись вручную. ' +
        'Один раз отметьте применённые: --adopt-through <последняя применённая версия>',
    };
  }

  const pending = sorted.filter((f) => !applied.has(f.version));
  const changed = sorted
    .filter((f) => applied.has(f.version) && applied.get(f.version) !== f.checksum)
    .map((f) => f.version);
  const unknown = [...applied.keys()].filter((v) => !known.has(v)).sort();

  // Применённая миграция новее ожидающей — файл добавили «в середину».
  const lastApplied = [...applied.keys()].filter((v) => known.has(v)).sort().at(-1);
  const outOfOrder = lastApplied ? pending.filter((f) => f.version < lastApplied).map((f) => f.version) : [];

  return { adopt: [], pending, changed, unknown, outOfOrder };
}

/**
 * Почему строка подключения не разбирается — без самого пароля (вывод идёт в лог CI).
 * null — строка выглядит правильно.
 */
export function explainDbUrl(url) {
  const s = String(url ?? '');
  if (!s.trim()) return 'пустая строка';
  if (s !== s.trim() || /\s/.test(s)) return 'в строке пробел или перенос строки — уберите их';
  if (!/^postgres(ql)?:\/\//.test(s)) return 'строка должна начинаться с postgresql://';
  if (/[<>]/.test(s)) return 'остались угловые скобки <…> из шаблона — вставьте настоящую строку';
  if (/…|\.\.\./.test(s)) return 'в строке осталось многоточие «…» из примера — скопируйте адрес сервера целиком из Supabase → Connect → Session pooler';
  if (/\[|\]/.test(s)) return 'остались квадратные скобки, например [YOUR-PASSWORD] — подставьте пароль без скобок';
  const rest = s.replace(/^postgres(ql)?:\/\//, '');
  const at = rest.lastIndexOf('@');
  if (at < 0) return 'нет «@» между паролем и адресом сервера';
  const cred = rest.slice(0, at);
  if (cred.includes('@')) return 'в пароле есть «@» — смените пароль на буквы и цифры';
  if (/[/?#%]/.test(cred)) return 'в пароле есть / ? # или % — смените пароль на буквы и цифры';
  try {
    new URL(s);
  } catch {
    return 'строка не разбирается как адрес — скопируйте её заново из Supabase → Connect → Session pooler';
  }
  return null;
}

/**
 * Список баз из tenants.json / секрета TENANTS_JSON. Принимает, как их обычно вставляют:
 *   [{ "name": "…", "url": "postgresql://…" }, …]   — основной вид;
 *   { "name": "…", "url": "…" }                     — одна база без скобок;
 *   { "tenants": [ … ] } или { "имя": "postgresql://…", … };
 *   то же самое, обёрнутое в кавычки (JSON внутри строки);
 *   строки подключения через запятую/перевод строки.
 * Значение в ошибках не печатаем — это секрет.
 */
export function parseTenants(raw) {
  let v = String(raw).trim();
  const fromUrls = (text) =>
    text.split(/[\s,;]+/).filter(Boolean).map((url, i) => ({ name: `база ${i + 1}`, url }));
  if (/^postgres(ql)?:\/\//.test(v)) return fromUrls(v);
  let parsed;
  try {
    parsed = JSON.parse(v);
    if (typeof parsed === 'string') parsed = /^postgres/.test(parsed.trim()) ? fromUrls(parsed) : JSON.parse(parsed);
  } catch {
    throw new Error('список баз (TENANTS_JSON) — не JSON. Нужен вид: [{"name":"raibuilding","url":"postgresql://…"}]');
  }
  if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.tenants)) parsed = parsed.tenants;
  if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') {
    parsed = 'url' in parsed
      ? [parsed]
      : Object.entries(parsed).map(([name, url]) => (typeof url === 'string' ? { name, url } : { name, ...url }));
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('список баз (TENANTS_JSON) пуст или не список. Нужен вид: [{"name":"raibuilding","url":"postgresql://…"}]');
  }
  return parsed.map((t, i) => ({ name: t?.name || `база ${i + 1}`, url: typeof t?.url === 'string' ? t.url.trim() : t?.url }));
}

/** Подсказка к ошибке подключения Postgres (код SQLSTATE или текст) — без секретов. */
export function connectHint(e) {
  const code = e?.code;
  const msg = String(e?.message ?? '');
  if (code === '28P01' || /password authentication failed/i.test(msg)) {
    return 'неверный пароль базы. Это пароль базы данных, а не аккаунта Supabase: Project Settings → Database → Reset database password (буквы и цифры), затем обновите строку во всех секретах, где она есть (окружения migrations и migrations-auto)';
  }
  if (/tenant or user not found/i.test(msg)) {
    return 'пользователь в строке должен быть postgres.<ref проекта> — скопируйте строку из Supabase → Connect → Session pooler';
  }
  if (/ENOTFOUND|ENETUNREACH|EHOSTUNREACH/.test(msg) || /ENETUNREACH|ENOTFOUND/.test(String(code))) {
    return 'адрес недоступен из GitHub (прямой адрес db.<ref>.supabase.co работает только по IPv6) — нужна строка Session pooler';
  }
  return null;
}
