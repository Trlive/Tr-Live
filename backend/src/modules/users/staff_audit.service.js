// Personel (admin / yardımcı admin) işlem kaydı. admin/admin.shared.js'den taşındı (davranış aynı) ve oradan yeniden
// dışa verilir: users modülü admin modülünü içe aktarmasın (modül döngüsü azaltma, test/module_graph.test.js).
export async function auditStaff(c, adminId, userId, action, meta) {
  await c.query(
    `INSERT INTO financial_audit_logs(admin_id, user_id, action, reference_type, metadata) VALUES($1,$2,$3,'user',$4)`,
    [adminId, userId, action, JSON.stringify(meta)],
  );
}
