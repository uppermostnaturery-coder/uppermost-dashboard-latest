-- Operational staging data only. All other environments are a no-op.
-- The explicitly targeted staging rollout sets this transaction-local marker.
-- Never set it while applying migrations to another project.
do $migration$
declare
 r public.communication_rules; old_version public.communication_template_versions; new_version uuid;
 input jsonb := $template${
  "logical_key": "UPPERMOST_ORDER_CONFIRMATION_V1",
  "name": "Uppermost order confirmation",
  "channel": "EMAIL",
  "category": "TRANSACTIONAL",
  "subject": "Your Uppermost order {{ order_number }}",
  "html_content": "<html><body style=\"background:#F3EFE8;color:#402C19;font-family:Arial,Helvetica,sans-serif;\"><table role=\"presentation\" width=\"600\" style=\"max-width:600px;background:#FFFDFA;\"><tr><td style=\"padding:32px;\"><h1 style=\"font-family:Georgia,serif;\">Your Uppermost order {{ order_number }}</h1><p>Hello {{ name }},</p><p>We have received your Uppermost order.<br><br>We will share a separate update when your order is on its way.</p><p>Order: {{ order_number }}<br>Payment status: {{ payment_status }}</p><p>With care,<br>The Uppermost team</p><p>Questions? <a href=\"mailto:info@uppermost.store\">info@uppermost.store</a></p><p>Uppermost Naturery Private Limited<br>{{ company_address }}</p></td></tr></table></body></html>",
  "text_content": "",
  "structured_content": {},
  "parameter_schema": {"required": ["order_number", "name", "payment_status", "company_address"], "body_parameters": []},
  "change_reason": "Staging only: /experience returns 404. Remove unavailable order link; use canonical direct content without changing shared Brevo #21."
}$template$::jsonb;
begin
 if current_setting('uppermost.staging_project_ref',true) is distinct from 'jwsivyxapfnyaafdcdos' then
  raise notice 'Skipping staging-only order confirmation content'; return;
 end if;
 select * into strict r from public.communication_rules where name='UPPERMOST_ORDER_CONFIRMATION_V1' for update;
 if not found or r.status<>'ACTIVE' or r.trigger_event_type<>'commerce.order.confirmed'
  or r.action_config#>>'{variables,company_address}' is distinct from 'B27, Mayfield Garden, Sector 50, Gurgaon, Haryana, 122018' then
  raise exception 'STAGING_ORDER_RULE_PRECONDITION_FAILED';
 end if;
 select v.* into strict old_version from public.communication_template_versions v
 join public.communication_templates t on t.id=v.template_id
 where v.id=(r.action_config#>>'{templates,EMAIL}')::uuid and t.logical_key='UPPERMOST_ORDER_CONFIRMATION_V1';
 if old_version.change_reason=input->>'change_reason' then return; end if;
 if old_version.status<>'ACTIVE' or old_version.channel<>'EMAIL' or old_version.category<>'TRANSACTIONAL'
  or old_version.html_content not like '%{{ order_url }}%' then raise exception 'STAGING_TEMPLATE_PRECONDITION_FAILED'; end if;
 new_version := public.comm_create_template_version(input,null);
 perform public.comm_activate_template(new_version);
 update public.communication_rules set action_config=jsonb_set(action_config,'{templates,EMAIL}',to_jsonb(new_version::text)),version=version+1,updated_at=now()
 where id=r.id and version=r.version;
 if not found then raise exception 'STAGING_RULE_VERSION_CONFLICT'; end if;
end $migration$;
