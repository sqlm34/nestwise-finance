-- Deploy receiver compatibility before the CRM can enqueue a reversal.
CREATE OR REPLACE FUNCTION nestwise.drain_order(p_connection text,p_order text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=nestwise,pg_temp AS $$
DECLARE o crm_orders_shadow; e source_events; ref source_events;
  amount bigint; delta bigint; debit text; credit text; tx uuid; totals jsonb; reason text;
BEGIN
  SELECT * INTO o FROM crm_orders_shadow
    WHERE connection_id=p_connection AND source_order_id=p_order FOR UPDATE;
  FOR e IN SELECT * FROM source_events WHERE connection_id=p_connection
    AND source_order_id=p_order AND status='waiting' ORDER BY order_revision LIMIT 100
  LOOP
    EXIT WHEN e.order_revision <> o.applied_revision+1;
    BEGIN
      amount := (e.payload->>'amount_cents')::bigint;
      delta := amount; debit := NULL; credit := NULL;
      IF o.state='voided' THEN RAISE EXCEPTION 'voided_order'; END IF;
      CASE e.kind
        WHEN 'job.payment_recorded' THEN debit:='clearing'; credit:='receipts';
        WHEN 'job.payment_entry_reversed' THEN
          -- This reverses a bookkeeping error on the original effective date.
          -- There was no second movement of cash and no customer refund.
          SELECT * INTO ref FROM source_events WHERE connection_id=e.connection_id
            AND source_order_id=e.source_order_id
            AND source_event_id=(e.payload->>'reference_event_id')::uuid
            AND status='posted' AND kind='job.payment_recorded' AND order_revision<e.order_revision;
          IF NOT FOUND OR amount IS DISTINCT FROM ref.effective_amount
            OR e.paid_at IS NULL OR e.paid_at IS DISTINCT FROM ref.paid_at
            OR ref.source_fact_id NOT LIKE 'offline:%'
            THEN RAISE EXCEPTION 'invalid_payment_reversal'; END IF;
          IF EXISTS (SELECT 1 FROM source_events prior WHERE prior.connection_id=e.connection_id
            AND prior.source_order_id=e.source_order_id AND prior.status='posted'
            AND prior.kind IN ('job.payment_entry_reversed','job.customer_refund_issued')
            AND prior.payload->>'reference_event_id'=ref.source_event_id::text)
            THEN RAISE EXCEPTION 'payment_already_adjusted'; END IF;
          PERFORM 1 FROM financial_accounts WHERE id=e.account_id FOR UPDATE;
          IF EXISTS (SELECT 1 FROM journal_transactions claimed
             WHERE claimed.event_id=ref.id AND
               (EXISTS (SELECT 1 FROM reconciliation_claims r
                  WHERE r.account_id=e.account_id AND r.kind='journal' AND r.claim=claimed.id::text)
               OR EXISTS (SELECT 1 FROM active_owner_settlements x WHERE x.transaction_id=claimed.id)))
             THEN RAISE EXCEPTION 'payment_already_reconciled'; END IF;
          debit:='receipts'; credit:='clearing';
        WHEN 'job.part_cost_recorded' THEN
          debit:='parts_cost';
          credit:=CASE e.payload->>'settlement' WHEN 'paid' THEN 'clearing' WHEN 'accrued' THEN 'parts_payable' END;
          IF credit IS NULL THEN RAISE EXCEPTION 'invalid_settlement'; END IF;
        WHEN 'job.processor_fee_recorded' THEN debit:='fees'; credit:='clearing';
        WHEN 'job.customer_refund_issued','job.supplier_credit_received','job.processor_fee_refunded','job.cost_corrected' THEN
          SELECT * INTO ref FROM source_events WHERE connection_id=e.connection_id
            AND source_order_id=e.source_order_id
            AND source_event_id=(e.payload->>'reference_event_id')::uuid
            AND status='posted' AND order_revision<e.order_revision;
          IF NOT FOUND THEN RAISE EXCEPTION 'reference_not_posted'; END IF;
          IF e.kind='job.cost_corrected' THEN
            IF ref.kind NOT IN ('job.part_cost_recorded','job.cost_corrected')
              THEN RAISE EXCEPTION 'invalid_cost_reference'; END IF;
            -- A linear correction chain prevents two corrections using the same base.
            IF EXISTS (SELECT 1 FROM source_events WHERE connection_id=e.connection_id
              AND status='posted' AND (payload->>'reference_event_id')::uuid=ref.source_event_id)
              THEN RAISE EXCEPTION 'reference_already_adjusted'; END IF;
            debit:='parts_cost';
            SELECT je.code INTO credit FROM journal_transactions jt JOIN journal_entries je
              ON je.transaction_id=jt.id WHERE jt.event_id=ref.id AND je.line=2;
            delta:=amount-ref.effective_amount;
          ELSE
            IF (e.kind='job.customer_refund_issued' AND ref.kind<>'job.payment_recorded')
              OR (e.kind='job.supplier_credit_received' AND ref.kind NOT IN ('job.part_cost_recorded','job.cost_corrected'))
              OR (e.kind='job.processor_fee_refunded' AND ref.kind<>'job.processor_fee_recorded')
              THEN RAISE EXCEPTION 'invalid_reference_type'; END IF;
            IF EXISTS (SELECT 1 FROM source_events WHERE connection_id=e.connection_id
              AND status='posted' AND kind='job.cost_corrected'
              AND (payload->>'reference_event_id')::uuid=ref.source_event_id)
              THEN RAISE EXCEPTION 'use_latest_cost_revision'; END IF;
            IF e.kind='job.customer_refund_issued' AND EXISTS (SELECT 1 FROM source_events prior
              WHERE prior.connection_id=e.connection_id AND prior.source_order_id=e.source_order_id
              AND prior.status='posted' AND prior.kind='job.payment_entry_reversed'
              AND prior.payload->>'reference_event_id'=ref.source_event_id::text)
              THEN RAISE EXCEPTION 'payment_already_adjusted'; END IF;
            IF amount + coalesce((SELECT sum(effective_amount) FROM source_events
              WHERE connection_id=e.connection_id AND status='posted' AND kind=e.kind
                AND (payload->>'reference_event_id')::uuid=ref.source_event_id),0) > ref.effective_amount
              THEN RAISE EXCEPTION 'refund_exceeds_source'; END IF;
            IF e.kind='job.customer_refund_issued' THEN debit:='refunds'; credit:='clearing';
            ELSIF e.kind='job.processor_fee_refunded' THEN debit:='clearing'; credit:='fees';
            ELSE
              SELECT je.code INTO debit FROM journal_transactions jt JOIN journal_entries je
                ON je.transaction_id=jt.id WHERE jt.event_id=ref.id AND je.line=2;
              credit:='parts_cost';
              IF (debit='clearing' AND e.paid_at IS NULL) OR (debit='parts_payable' AND e.paid_at IS NOT NULL)
                THEN RAISE EXCEPTION 'invalid_credit_payment_date'; END IF;
            END IF;
          END IF;
        WHEN 'job.financials_finalized' THEN
          SELECT jsonb_build_object(
            'payments_cents',coalesce(-sum(je.cents) FILTER (WHERE code='receipts'),0),
            'refunds_cents',coalesce(sum(je.cents) FILTER (WHERE code='refunds'),0),
            'parts_net_cents',coalesce(sum(je.cents) FILTER (WHERE code='parts_cost'),0),
            'fees_net_cents',coalesce(sum(je.cents) FILTER (WHERE code='fees'),0))
          INTO totals FROM journal_entries je JOIN journal_transactions jt ON jt.id=je.transaction_id
            JOIN source_events se ON se.id=jt.event_id
            WHERE se.connection_id=e.connection_id AND se.source_order_id=e.source_order_id;
          IF totals IS DISTINCT FROM e.payload->'totals' THEN RAISE EXCEPTION 'snapshot_mismatch'; END IF;
          o.state:='finalized';
        WHEN 'job.reopened' THEN o.state:='open';
        WHEN 'job.voided' THEN
          IF EXISTS (SELECT je.code FROM journal_entries je
            JOIN journal_transactions jt ON jt.id=je.transaction_id JOIN source_events se ON se.id=jt.event_id
            WHERE se.connection_id=e.connection_id AND se.source_order_id=e.source_order_id
            GROUP BY je.code HAVING sum(je.cents)<>0) THEN RAISE EXCEPTION 'void_has_financial_history'; END IF;
          o.state:='voided';
        ELSE RAISE EXCEPTION 'unsupported_event';
      END CASE;
      IF debit IS NOT NULL THEN
        IF amount IS NULL OR amount<0 OR amount>9007199254740991
          OR (amount=0 AND e.kind<>'job.cost_corrected') THEN RAISE EXCEPTION 'invalid_amount'; END IF;
        IF delta=0 THEN RAISE EXCEPTION 'no_change_correction'; END IF;
        INSERT INTO journal_transactions(workspace_id,account_id,event_id,occurred_at,paid_at)
          VALUES(e.workspace_id,e.account_id,e.id,e.occurred_at,e.paid_at) RETURNING id INTO tx;
        INSERT INTO journal_entries VALUES(tx,e.workspace_id,1,debit,delta),(tx,e.workspace_id,2,credit,-delta);
      END IF;
      UPDATE source_events SET status=CASE WHEN debit IS NULL THEN 'asserted' ELSE 'posted' END,
        effective_amount=amount,error_code=NULL WHERE id=e.id;
      INSERT INTO audit_logs(workspace_id,event_id,action) VALUES(e.workspace_id,e.id,'applied');
      o.applied_revision:=e.order_revision;
      UPDATE crm_orders_shadow SET applied_revision=o.applied_revision,state=o.state
        WHERE connection_id=p_connection AND source_order_id=p_order;
    EXCEPTION WHEN raise_exception OR invalid_text_representation OR numeric_value_out_of_range THEN
      GET STACKED DIAGNOSTICS reason=MESSAGE_TEXT;
      -- Internal exception text never leaves the database as an HTTP response.
      UPDATE source_events SET status='needs_review',error_code=left(reason,100) WHERE id=e.id;
      INSERT INTO audit_logs(workspace_id,event_id,action) VALUES(e.workspace_id,e.id,'needs_review');
      EXIT;
    END;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION nestwise.user_reconciliation_candidates(p_subject text,p_workspace uuid,p_account uuid,p_from date,p_to date,p_cursor uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=nestwise,pg_temp AS $$
DECLARE actor uuid; anchor_time timestamptz; result jsonb;
BEGIN
  SELECT id INTO actor FROM users WHERE subject=p_subject;
  IF actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM memberships m JOIN financial_accounts a ON a.workspace_id=m.workspace_id
    WHERE m.user_id=actor AND m.workspace_id=p_workspace AND a.id=p_account
      AND (m.all_accounts OR EXISTS (SELECT 1 FROM account_grants g WHERE g.workspace_id=m.workspace_id
        AND g.user_id=actor AND g.account_id=p_account))) THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to-p_from>365
    OR p_from<'0002-01-01'::date OR p_to>'9998-12-31'::date THEN RAISE EXCEPTION 'invalid_filters'; END IF;
  IF p_cursor IS NOT NULL THEN
    SELECT paid_at INTO anchor_time FROM journal_transactions
    WHERE id=p_cursor AND workspace_id=p_workspace AND account_id=p_account AND paid_at IS NOT NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid_cursor'; END IF;
  END IF;
  WITH candidates AS (
    SELECT jt.id,jt.occurred_at,jt.paid_at,jt.posted_at,se.source_event_id,se.source_order_id,se.kind
    FROM journal_transactions jt JOIN journal_sources se ON se.journal_id=jt.id
    WHERE jt.workspace_id=p_workspace AND jt.account_id=p_account AND se.status='posted'
      AND jt.paid_at >= (p_from::timestamp AT TIME ZONE 'UTC')
      AND jt.paid_at < ((p_to+1)::timestamp AT TIME ZONE 'UTC')
      AND se.kind IN ('job.payment_recorded','job.customer_refund_issued','job.part_cost_recorded',
        'job.supplier_credit_received','job.processor_fee_recorded','job.processor_fee_refunded','manual.income','manual.expense','manual.transfer','manual.refund')
      AND NOT EXISTS (SELECT 1 FROM source_events reversal
        WHERE reversal.account_id=jt.account_id AND reversal.workspace_id=jt.workspace_id
        AND reversal.source_order_id=se.source_order_id AND reversal.kind='job.payment_entry_reversed'
        AND reversal.status='posted' AND reversal.payload->>'reference_event_id'=se.source_event_id::text)
      AND EXISTS(SELECT 1 FROM journal_entries je WHERE je.transaction_id=jt.id AND je.code='clearing' AND je.cents<>0)
      AND (p_cursor IS NULL OR (jt.paid_at,jt.id)>(anchor_time,p_cursor))
    ORDER BY jt.paid_at,jt.id LIMIT 101
  ), numbered AS (
    SELECT *,row_number() OVER(ORDER BY paid_at,id) n FROM candidates
  ), page AS (
    SELECT id,occurred_at,paid_at,posted_at,source_event_id,source_order_id,kind,n,
      (SELECT jsonb_agg(jsonb_build_object('code',code,'cents',cents::text) ORDER BY line)
        FROM journal_entries WHERE transaction_id=numbered.id) entries FROM numbered WHERE n<=100
  )
  SELECT jsonb_build_object('entries',coalesce(jsonb_agg(to_jsonb(page)-'n' ORDER BY n),'[]'::jsonb),
    'limit',100,'next_cursor',CASE WHEN (SELECT count(*) FROM candidates)>100
      THEN (SELECT id::text FROM numbered WHERE n=100) ELSE NULL END) INTO result FROM page;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION nestwise.user_reconciliation_candidates(text,uuid,uuid,date,date,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION nestwise.user_reconciliation_candidates(text,uuid,uuid,date,date,uuid) TO nestwise_api;

CREATE OR REPLACE FUNCTION nestwise.save_reconciliation(p_subject text,p_workspace uuid,p_account uuid,p_payload jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=nestwise,pg_temp AS $$
DECLARE actor uuid; group_id uuid; previous reconciliation_groups%ROWTYPE; item jsonb; bank_sum numeric; journal_sum numeric; valid_count int; claim_key text;
BEGIN
  actor:=reconciliation_actor(p_subject,p_workspace,p_account,true);
  -- Serialize claims/reversals for this account, including simultaneous devices.
  PERFORM 1 FROM financial_accounts WHERE id=p_account FOR UPDATE;
  actor:=reconciliation_actor(p_subject,p_workspace,p_account,true);
  IF p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR jsonb_typeof(p_payload->'rows') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_payload->'transactions') IS DISTINCT FROM 'array' OR (p_payload->>'file_hash') IS NULL
    OR (p_payload->>'file_hash')!~'^[0-9a-f]{64}$' OR (p_payload->>'id') IS NULL THEN RAISE EXCEPTION 'invalid_reconciliation'; END IF;
  group_id:=(p_payload->>'id')::uuid;
  IF (SELECT count(*) FROM jsonb_object_keys(p_payload))<>4 THEN RAISE EXCEPTION 'invalid_reconciliation'; END IF;
  SELECT * INTO previous FROM reconciliation_groups WHERE id=group_id;
  IF FOUND THEN
    IF previous.workspace_id<>p_workspace OR previous.account_id<>p_account OR previous.created_by<>actor
      OR previous.file_hash<>p_payload->>'file_hash' OR previous.rows<>p_payload->'rows' OR previous.transactions<>p_payload->'transactions'
      THEN RAISE EXCEPTION 'reconciliation_conflict'; END IF;
    RETURN group_id; -- Retries do not resurrect a canceled assertion.
  END IF;
  IF jsonb_array_length(p_payload->'rows') NOT BETWEEN 1 AND 20 OR jsonb_array_length(p_payload->'transactions') NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'invalid_reconciliation'; END IF;
  bank_sum:=0;
  FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'rows') LOOP
    IF (SELECT count(*) FROM jsonb_object_keys(item))<>4 THEN RAISE EXCEPTION 'invalid_reconciliation'; END IF;
    IF jsonb_typeof(item)<>'object' OR (item->>'line') IS NULL OR (item->>'line')!~'^[0-9]+$' OR (item->>'line')::int NOT BETWEEN 2 AND 5001
      OR (item->>'date') IS NULL OR (item->>'date')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR (item->>'date')::date NOT BETWEEN '0002-01-01'::date AND '9998-12-31'::date
      OR (item->>'cents') IS NULL OR (item->>'cents')!~'^-?[1-9][0-9]{0,15}$' OR abs((item->>'cents')::numeric)>9007199254740991
      OR (item->>'text_hash') IS NULL OR (item->>'text_hash')!~'^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'invalid_reconciliation'; END IF;
    bank_sum:=bank_sum+(item->>'cents')::numeric;
  END LOOP;
  IF bank_sum=0 OR (SELECT max((r->>'date')::date)-min((r->>'date')::date) FROM jsonb_array_elements(p_payload->'rows') r)>365
    OR (SELECT count(DISTINCT r->>'line') FROM jsonb_array_elements(p_payload->'rows') r)<>jsonb_array_length(p_payload->'rows')
    OR (SELECT count(DISTINCT value) FROM jsonb_array_elements_text(p_payload->'transactions'))<>jsonb_array_length(p_payload->'transactions') THEN RAISE EXCEPTION 'invalid_reconciliation'; END IF;
  SELECT count(DISTINCT jt.id),sum(je.cents) INTO valid_count,journal_sum
    FROM jsonb_array_elements_text(p_payload->'transactions') ids
    JOIN journal_transactions jt ON jt.id=ids.value::uuid AND jt.workspace_id=p_workspace AND jt.account_id=p_account
    JOIN journal_sources se ON se.journal_id=jt.id AND se.status='posted'
    JOIN journal_entries je ON je.transaction_id=jt.id AND je.code='clearing' AND je.cents<>0
    WHERE se.kind IN ('job.payment_recorded','job.part_cost_recorded','job.customer_refund_issued','job.supplier_credit_received','job.processor_fee_recorded','job.processor_fee_refunded','manual.income','manual.expense','manual.transfer','manual.refund')
      AND NOT EXISTS (SELECT 1 FROM source_events reversal
        WHERE reversal.account_id=jt.account_id AND reversal.workspace_id=jt.workspace_id
        AND reversal.source_order_id=se.source_order_id AND reversal.kind='job.payment_entry_reversed'
        AND reversal.status='posted' AND reversal.payload->>'reference_event_id'=se.source_event_id::text)
      AND jt.paid_at IS NOT NULL AND EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'rows') r
        WHERE abs((jt.paid_at AT TIME ZONE 'UTC')::date-(r->>'date')::date)<=7);
  IF valid_count<>jsonb_array_length(p_payload->'transactions') OR journal_sum IS DISTINCT FROM bank_sum THEN RAISE EXCEPTION 'reconciliation_mismatch'; END IF;
  INSERT INTO reconciliation_groups(id,workspace_id,account_id,created_by,file_hash,rows,transactions,amount)
    VALUES(group_id,p_workspace,p_account,actor,p_payload->>'file_hash',p_payload->'rows',p_payload->'transactions',bank_sum);
  BEGIN
    FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'rows') LOOP
      INSERT INTO reconciliation_claims VALUES(p_account,'bank_line',(p_payload->>'file_hash')||':'||(item->>'line'),group_id);
      claim_key:=(item->>'date')||':'||(item->>'cents')||':'||(item->>'text_hash');
      INSERT INTO reconciliation_claims VALUES(p_account,'bank_fingerprint',claim_key,group_id);
    END LOOP;
    INSERT INTO reconciliation_claims SELECT p_account,'journal',value::uuid::text,group_id FROM jsonb_array_elements_text(p_payload->'transactions');
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'reconciliation_conflict'; END;
  RETURN group_id;
END $$;
