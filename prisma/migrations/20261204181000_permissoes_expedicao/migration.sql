INSERT INTO "Permission" (id, module, action, key)
VALUES
  (gen_random_uuid()::text, 'expedicao', 'view', 'expedicao:view'),
  (gen_random_uuid()::text, 'expedicao', 'edit', 'expedicao:edit'),
  (gen_random_uuid()::text, 'retirada', 'view', 'retirada:view')
ON CONFLICT (key) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.key IN ('expedicao:view', 'expedicao:edit', 'retirada:view')
ON CONFLICT DO NOTHING;
