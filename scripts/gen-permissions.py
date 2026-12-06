"""Генерирует packages/contracts/src/permissions.ts из docs/03-product/user-roles.md §3.
Запуск: python3 scripts/gen-permissions.py"""
import re, json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
rows = []
for line in (root / 'docs/03-product/user-roles.md').read_text().splitlines():
    m = re.match(r'^\| `([a-z_]+(?:\.[a-z_]+){1,2})` \| ([^|]+)\|(.*)$', line)
    if not m:
        continue
    cells = [c.strip() for c in m.group(3).split('|')][:7]
    if len(cells) < 7:
        continue
    rows.append((m.group(1), m.group(2).strip(), cells))
roles = ['owner', 'manager', 'admin', 'doctor', 'assistant', 'accountant', 'storekeeper']
def norm(v):
    v = re.sub(r'[⁰¹²³⁴⁵⁶⁷⁸⁹]+', '', v).strip()
    return {'org': 'org', 'br': 'branch', 'own': 'own'}.get(v)
out = ["// СГЕНЕРИРОВАНО scripts/gen-permissions.py из docs/03-product/user-roles.md §3. Не редактировать вручную.", "",
       "export type PermissionScope = 'org' | 'branch' | 'own'", "", "export const PERMISSIONS = {"]
out += [f"  '{c}': {json.dumps(d, ensure_ascii=False)}," for c, d, _ in rows]
out += ["} as const", "", "export type PermissionCode = keyof typeof PERMISSIONS", "",
        "export const SYSTEM_ROLE_CODES = " + json.dumps(roles) + " as const",
        "export type SystemRoleCode = (typeof SYSTEM_ROLE_CODES)[number]", "",
        "/** Шаблоны системных ролей: право → scope (D-008, user-roles §3). */",
        "export const SYSTEM_ROLE_TEMPLATES: Record<SystemRoleCode, Partial<Record<PermissionCode, PermissionScope>>> = {"]
for i, r in enumerate(roles):
    out.append(f"  {r}: {{")
    out += [f"    '{c}': '{norm(cells[i])}'," for c, _, cells in rows if norm(cells[i])]
    out.append("  },")
out.append("}")
(root / 'packages/contracts/src/permissions.ts').write_text('\n'.join(out) + '\n')
print(len(rows), 'permissions')
