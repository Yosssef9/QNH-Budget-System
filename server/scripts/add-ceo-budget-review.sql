-- Additive, rerunnable migration. Run against a restored production backup first.
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;
  IF COL_LENGTH('dbo.BS_financial_years','ceo_review_required') IS NULL
  BEGIN
    ALTER TABLE dbo.BS_financial_years ADD ceo_review_required BIT NOT NULL CONSTRAINT DF_BS_fy_ceo_required DEFAULT (1);
    EXEC(N'UPDATE dbo.BS_financial_years SET ceo_review_required = 0 WHERE status <> ''OPEN''');
  END;
  IF COL_LENGTH('dbo.BS_financial_years','ceo_review_finalized_at') IS NULL
    ALTER TABLE dbo.BS_financial_years ADD ceo_review_finalized_at DATETIME2(3) NULL, ceo_review_finalized_by INT NULL;
  IF COL_LENGTH('dbo.BS_category_budget_packages','ceo_review_state') IS NULL
    ALTER TABLE dbo.BS_category_budget_packages ADD ceo_review_state VARCHAR(20) NOT NULL CONSTRAINT DF_BS_package_ceo_state DEFAULT ('WAITING'),
      ceo_submitted_at DATETIME2(3) NULL, ceo_submitted_by INT NULL, ceo_completed_at DATETIME2(3) NULL, ceo_completed_by INT NULL,
      ceo_returned_at DATETIME2(3) NULL, ceo_returned_by INT NULL, ceo_return_reason NVARCHAR(1000) NULL,
      executive_return_stage VARCHAR(3) NULL;
  IF COL_LENGTH('dbo.BS_category_budget_package_items','ceo_review_status') IS NULL
    ALTER TABLE dbo.BS_category_budget_package_items ADD ceo_review_status VARCHAR(30) NOT NULL CONSTRAINT DF_BS_package_item_ceo_status DEFAULT ('PENDING'),
      ceo_review_note NVARCHAR(1000) NULL, ceo_reviewed_at DATETIME2(3) NULL, ceo_reviewed_by INT NULL;
  IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_BS_package_ceo_state')
    EXEC(N'ALTER TABLE dbo.BS_category_budget_packages WITH CHECK ADD CONSTRAINT CK_BS_package_ceo_state CHECK (ceo_review_state IN (''WAITING'',''IN_REVIEW'',''RETURNED'',''COMPLETED''))');
  IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_BS_package_item_ceo_status')
    EXEC(N'ALTER TABLE dbo.BS_category_budget_package_items WITH CHECK ADD CONSTRAINT CK_BS_package_item_ceo_status CHECK (ceo_review_status IN (''PENDING'',''ACCEPTED'',''NEEDS_MODIFICATION''))');
  IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_BS_package_exec_return_stage')
    EXEC(N'ALTER TABLE dbo.BS_category_budget_packages WITH CHECK ADD CONSTRAINT CK_BS_package_exec_return_stage CHECK (executive_return_stage IN (''CFO'',''CEO''))');
  IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name='FK_BS_fy_ceo_finalized_by')
    EXEC(N'ALTER TABLE dbo.BS_financial_years WITH CHECK ADD CONSTRAINT FK_BS_fy_ceo_finalized_by FOREIGN KEY(ceo_review_finalized_by) REFERENCES dbo.users(USER_ID)');
  IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name='FK_BS_package_ceo_submitted_by')
    EXEC(N'ALTER TABLE dbo.BS_category_budget_packages WITH CHECK ADD CONSTRAINT FK_BS_package_ceo_submitted_by FOREIGN KEY(ceo_submitted_by) REFERENCES dbo.users(USER_ID)');
  IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name='FK_BS_package_ceo_completed_by')
    EXEC(N'ALTER TABLE dbo.BS_category_budget_packages WITH CHECK ADD CONSTRAINT FK_BS_package_ceo_completed_by FOREIGN KEY(ceo_completed_by) REFERENCES dbo.users(USER_ID)');
  IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name='FK_BS_package_ceo_returned_by')
    EXEC(N'ALTER TABLE dbo.BS_category_budget_packages WITH CHECK ADD CONSTRAINT FK_BS_package_ceo_returned_by FOREIGN KEY(ceo_returned_by) REFERENCES dbo.users(USER_ID)');
  IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name='FK_BS_package_item_ceo_reviewed_by')
    EXEC(N'ALTER TABLE dbo.BS_category_budget_package_items WITH CHECK ADD CONSTRAINT FK_BS_package_item_ceo_reviewed_by FOREIGN KEY(ceo_reviewed_by) REFERENCES dbo.users(USER_ID)');
  IF NOT EXISTS (SELECT 1 FROM dbo.BS_budget_roles WHERE role_code='CEO')
    INSERT dbo.BS_budget_roles(name,description,role_code,is_active) VALUES ('CEO','Independent final executive budget review; no financial year management.','CEO',1);
  IF COL_LENGTH('dbo.BS_cfo_package_item_return_snapshots','review_stage') IS NULL
    ALTER TABLE dbo.BS_cfo_package_item_return_snapshots ADD review_stage VARCHAR(3) NOT NULL CONSTRAINT DF_BS_item_return_review_stage DEFAULT ('CFO');
  IF COL_LENGTH('dbo.BS_cfo_package_return_totals','review_stage') IS NULL
    ALTER TABLE dbo.BS_cfo_package_return_totals ADD review_stage VARCHAR(3) NOT NULL CONSTRAINT DF_BS_total_return_review_stage DEFAULT ('CFO');
  -- Keep existing permission group constraint; these are executive review permissions.
  DECLARE @sort INT = ISNULL((SELECT MAX(sort_order) FROM dbo.BS_budget_permissions),0);
  IF NOT EXISTS (SELECT 1 FROM dbo.BS_budget_permissions WHERE permission_code='can_view_ceo_category_budget_packages')
    INSERT dbo.BS_budget_permissions(permission_code,name,description,permission_group,sort_order,is_active)
      VALUES ('can_view_ceo_category_budget_packages','View CEO Budget Review','View budgets handed off by CFO.','CFO',@sort+1,1);
  IF NOT EXISTS (SELECT 1 FROM dbo.BS_budget_permissions WHERE permission_code='can_approve_ceo_category_budget_packages')
    INSERT dbo.BS_budget_permissions(permission_code,name,description,permission_group,sort_order,is_active)
      VALUES ('can_approve_ceo_category_budget_packages','Approve CEO Budget Review','Review, return, complete and finalize CEO budget approval.','CFO',@sort+2,1);
  INSERT dbo.BS_budget_role_permissions(role_id,permission_id)
    SELECT r.id,p.id FROM dbo.BS_budget_roles r CROSS JOIN dbo.BS_budget_permissions p
    WHERE r.role_code='CEO' AND p.permission_code IN ('can_view_ceo_category_budget_packages','can_approve_ceo_category_budget_packages')
      AND NOT EXISTS (SELECT 1 FROM dbo.BS_budget_role_permissions rp WHERE rp.role_id=r.id AND rp.permission_id=p.id);
  -- If deployment occurs after an already valid CFO annual finalization, hand off
  -- that OPEN year without changing any CFO decision. Never approve on CEO's behalf.
  EXEC(N'UPDATE pkg SET ceo_review_state = ''IN_REVIEW'', ceo_submitted_at = h.created_at, ceo_submitted_by = h.created_by
    FROM dbo.BS_category_budget_packages pkg JOIN dbo.BS_financial_years fy ON fy.id=pkg.financial_year_id
    CROSS APPLY (SELECT TOP 1 created_at,created_by FROM dbo.BS_budget_workflow_history h
      WHERE h.financial_year_id=fy.id AND h.entity_type=''FINANCIAL_YEAR'' AND h.entity_id=fy.id
      AND h.action=''CFO_ANNUAL_PACKAGE_REVIEW_FINALIZED''
      AND NOT EXISTS (SELECT 1 FROM dbo.BS_budget_workflow_history x WHERE x.financial_year_id=fy.id AND x.entity_type=''FINANCIAL_YEAR'' AND x.entity_id=fy.id AND x.action=''CFO_ANNUAL_PACKAGE_REVIEW_INVALIDATED_BY_CEO'' AND x.id>h.id)
      ORDER BY h.id DESC) h
    WHERE fy.status=''OPEN'' AND fy.ceo_review_required=1 AND pkg.ceo_review_state=''WAITING'' AND pkg.status=''CFO_REVIEW_COMPLETED''
      AND NOT EXISTS (SELECT 1 FROM dbo.BS_category_budget_packages p WHERE p.financial_year_id=fy.id AND p.status<>''CFO_REVIEW_COMPLETED'')');
  COMMIT;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK;
  THROW;
END CATCH;
