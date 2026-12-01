-- Allow approved contractor and stipend payment vouchers to receive QR-backed issuances.
-- Existing production schemas may still have the original three-value constraint.
ALTER TABLE document_issuances
  DROP CONSTRAINT IF EXISTS document_issuances_document_type_check;

ALTER TABLE document_issuances
  ADD CONSTRAINT document_issuances_document_type_check
  CHECK (document_type IN ('invoice', 'receipt', 'payslip', 'payment_voucher'));
