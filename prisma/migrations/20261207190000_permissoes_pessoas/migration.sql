INSERT INTO "Permission" (id, module, action, key)
SELECT gen_random_uuid()::text, 'pessoas', acao, 'pessoas:' || acao
FROM (VALUES ('view'), ('create'), ('edit'), ('delete'), ('approve')) AS a(acao)
ON CONFLICT (key) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.module = 'pessoas'
ON CONFLICT DO NOTHING;
