
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "admin_profiles": {
                  Row: {
                    "created_at": string,"full_name": string | null,"id": string,"is_verified": boolean | null,"role": string,"store_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"full_name"?: string | null,"id": string,"is_verified"?: boolean | null,"role"?: string,"store_id": string
                  }
                  Update: {
                    "created_at"?: string,"full_name"?: string | null,"id"?: string,"is_verified"?: boolean | null,"role"?: string,"store_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "admin_profiles_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_caja": {
                  Row: {
                    "actor_id": string | null,"actor_name": string | null,"actor_role": string | null,"created_at": string,"event_type": string,"id": string,"metadata": Json | null,"session_id": string | null,"store_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"created_at"?: string,"event_type": string,"id"?: string,"metadata"?: Json | null,"session_id"?: string | null,"store_id": string
                  }
                  Update: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"created_at"?: string,"event_type"?: string,"id"?: string,"metadata"?: Json | null,"session_id"?: string | null,"store_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_caja_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_caja_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "cash_sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_caja_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_logs": {
                  Row: {
                    "actor_id": string | null,"actor_name": string | null,"actor_role": string | null,"created_at": string | null,"event_type": string,"id": string,"ip_address": string | null,"metadata": Json | null,"resource_id": string | null,"review_notes": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"severity": string | null,"store_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"created_at"?: string | null,"event_type": string,"id"?: string,"ip_address"?: string | null,"metadata"?: Json | null,"resource_id"?: string | null,"review_notes"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"severity"?: string | null,"store_id"?: string | null
                  }
                  Update: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"created_at"?: string | null,"event_type"?: string,"id"?: string,"ip_address"?: string | null,"metadata"?: Json | null,"resource_id"?: string | null,"review_notes"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"severity"?: string | null,"store_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_logs_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_logs_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_precios": {
                  Row: {
                    "actor_name": string | null,"actor_role": string | null,"changed_by": string | null,"created_at": string,"id": string,"new_cost": number | null,"new_price": number | null,"old_cost": number | null,"old_price": number | null,"product_id": string | null,"store_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_name"?: string | null,"actor_role"?: string | null,"changed_by"?: string | null,"created_at"?: string,"id"?: string,"new_cost"?: number | null,"new_price"?: number | null,"old_cost"?: number | null,"old_price"?: number | null,"product_id"?: string | null,"store_id": string
                  }
                  Update: {
                    "actor_name"?: string | null,"actor_role"?: string | null,"changed_by"?: string | null,"created_at"?: string,"id"?: string,"new_cost"?: number | null,"new_price"?: number | null,"old_cost"?: number | null,"old_price"?: number | null,"product_id"?: string | null,"store_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_precios_changed_by_fkey"
      columns: ["changed_by"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_precios_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_precios_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_seguridad": {
                  Row: {
                    "actor_id": string | null,"actor_name": string | null,"actor_role": string | null,"created_at": string,"event_type": string,"id": string,"ip_address": string | null,"metadata": Json | null,"store_id": string | null,"user_agent": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"created_at"?: string,"event_type": string,"id"?: string,"ip_address"?: string | null,"metadata"?: Json | null,"store_id"?: string | null,"user_agent"?: string | null
                  }
                  Update: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"created_at"?: string,"event_type"?: string,"id"?: string,"ip_address"?: string | null,"metadata"?: Json | null,"store_id"?: string | null,"user_agent"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_seguridad_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_seguridad_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_ventas": {
                  Row: {
                    "actor_id": string | null,"actor_name": string | null,"actor_role": string | null,"created_at": string,"event_type": string,"id": string,"metadata": Json | null,"sale_id": string | null,"store_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"created_at"?: string,"event_type": string,"id"?: string,"metadata"?: Json | null,"sale_id"?: string | null,"store_id": string
                  }
                  Update: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"created_at"?: string,"event_type"?: string,"id"?: string,"metadata"?: Json | null,"sale_id"?: string | null,"store_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_ventas_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_ventas_sale_id_fkey"
      columns: ["sale_id"]
isOneToOne: false
      referencedRelation: "sales"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_ventas_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"cash_movements": {
                  Row: {
                    "actor_id": string | null,"actor_name": string | null,"actor_role": string | null,"amount": number,"category": string | null,"created_at": string,"description": string,"id": string,"movement_type": string,"payment_method": string,"sale_id": string | null,"session_id": string,"voucher_ref": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"amount": number,"category"?: string | null,"created_at"?: string,"description": string,"id"?: string,"movement_type": string,"payment_method"?: string,"sale_id"?: string | null,"session_id": string,"voucher_ref"?: string | null
                  }
                  Update: {
                    "actor_id"?: string | null,"actor_name"?: string | null,"actor_role"?: string | null,"amount"?: number,"category"?: string | null,"created_at"?: string,"description"?: string,"id"?: string,"movement_type"?: string,"payment_method"?: string,"sale_id"?: string | null,"session_id"?: string,"voucher_ref"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "cash_movements_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cash_movements_sale_id_fkey"
      columns: ["sale_id"]
isOneToOne: false
      referencedRelation: "sales"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "cash_movements_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "cash_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"cash_sessions": {
                  Row: {
                    "actual_balance": number | null,"closed_at": string | null,"closed_by": string | null,"closed_by_name": string | null,"closed_by_role": string | null,"closing_attempts": number,"difference": number | null,"expected_balance": number | null,"forced_close": boolean,"forced_close_without_count": boolean,"id": string,"opened_at": string,"opened_by": string,"opened_by_name": string | null,"opened_by_role": string | null,"opening_balance": number,"status": string,"store_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actual_balance"?: number | null,"closed_at"?: string | null,"closed_by"?: string | null,"closed_by_name"?: string | null,"closed_by_role"?: string | null,"closing_attempts"?: number,"difference"?: number | null,"expected_balance"?: number | null,"forced_close"?: boolean,"forced_close_without_count"?: boolean,"id"?: string,"opened_at"?: string,"opened_by": string,"opened_by_name"?: string | null,"opened_by_role"?: string | null,"opening_balance": number,"status"?: string,"store_id": string
                  }
                  Update: {
                    "actual_balance"?: number | null,"closed_at"?: string | null,"closed_by"?: string | null,"closed_by_name"?: string | null,"closed_by_role"?: string | null,"closing_attempts"?: number,"difference"?: number | null,"expected_balance"?: number | null,"forced_close"?: boolean,"forced_close_without_count"?: boolean,"id"?: string,"opened_at"?: string,"opened_by"?: string,"opened_by_name"?: string | null,"opened_by_role"?: string | null,"opening_balance"?: number,"status"?: string,"store_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "cash_sessions_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"client_ledger": {
                  Row: {
                    "actor_name": string | null,"actor_role": string | null,"amount": number,"client_id": string,"created_at": string | null,"created_by": string | null,"id": string,"new_balance": number,"previous_balance": number,"reference_id": string | null,"store_id": string,"transaction_type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_name"?: string | null,"actor_role"?: string | null,"amount": number,"client_id": string,"created_at"?: string | null,"created_by"?: string | null,"id"?: string,"new_balance"?: never,"previous_balance"?: number,"reference_id"?: string | null,"store_id": string,"transaction_type": string
                  }
                  Update: {
                    "actor_name"?: string | null,"actor_role"?: string | null,"amount"?: number,"client_id"?: string,"created_at"?: string | null,"created_by"?: string | null,"id"?: string,"new_balance"?: never,"previous_balance"?: number,"reference_id"?: string | null,"store_id"?: string,"transaction_type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_ledger_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "client_ledger_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "client_ledger_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"client_lifecycle_audit": {
                  Row: {
                    "actor_id": string,"actor_name": string,"actor_role": string,"client_id": string,"created_at": string,"event_type": string,"id": string,"store_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"actor_name": string,"actor_role": string,"client_id": string,"created_at"?: string,"event_type": string,"id"?: string,"store_id": string
                  }
                  Update: {
                    "actor_id"?: string,"actor_name"?: string,"actor_role"?: string,"client_id"?: string,"created_at"?: string,"event_type"?: string,"id"?: string,"store_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_lifecycle_audit_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"client_registration_confirmations": {
                  Row: {
                    "client_id": string,"confirmed_at": string,"created_by_name": string,"created_by_user_id": string,"id": string,"store_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": string,"confirmed_at"?: string,"created_by_name": string,"created_by_user_id": string,"id"?: string,"store_id": string
                  }
                  Update: {
                    "client_id"?: string,"confirmed_at"?: string,"created_by_name"?: string,"created_by_user_id"?: string,"id"?: string,"store_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "client_registration_confirmations_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"clients": {
                  Row: {
                    "balance": number,"created_at": string,"credit_limit": number,"deleted_at": string | null,"id": string,"id_number": string,"is_deleted": boolean,"name": string,"phone": string | null,"store_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "balance"?: number,"created_at"?: string,"credit_limit"?: number,"deleted_at"?: string | null,"id"?: string,"id_number": string,"is_deleted"?: boolean,"name": string,"phone"?: string | null,"store_id": string,"updated_at"?: string
                  }
                  Update: {
                    "balance"?: number,"created_at"?: string,"credit_limit"?: number,"deleted_at"?: string | null,"id"?: string,"id_number"?: string,"is_deleted"?: boolean,"name"?: string,"phone"?: string | null,"store_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "clients_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"daily_passes": {
                  Row: {
                    "approved_at": string | null,"approved_by": string | null,"auth_user_id": string | null,"device_fingerprint": string | null,"employee_id": string,"id": string,"pass_date": string,"requested_at": string,"resolved_at": string | null,"resolved_by": string | null,"retry_count": number | null,"status": string,"store_id": string | null,"updated_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"auth_user_id"?: string | null,"device_fingerprint"?: string | null,"employee_id": string,"id"?: string,"pass_date"?: string,"requested_at"?: string,"resolved_at"?: string | null,"resolved_by"?: string | null,"retry_count"?: number | null,"status"?: string,"store_id"?: string | null,"updated_at"?: string | null
                  }
                  Update: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"auth_user_id"?: string | null,"device_fingerprint"?: string | null,"employee_id"?: string,"id"?: string,"pass_date"?: string,"requested_at"?: string,"resolved_at"?: string | null,"resolved_by"?: string | null,"retry_count"?: number | null,"status"?: string,"store_id"?: string | null,"updated_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "daily_passes_employee_id_fkey"
      columns: ["employee_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "daily_passes_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"employees": {
                  Row: {
                    "created_at": string,"id": string,"is_active": boolean | null,"name": string,"permissions": Json | null,"store_id": string,"updated_at": string,"username": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"is_active"?: boolean | null,"name": string,"permissions"?: Json | null,"store_id": string,"updated_at"?: string,"username": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"is_active"?: boolean | null,"name"?: string,"permissions"?: Json | null,"store_id"?: string,"updated_at"?: string,"username"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "employees_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"inventory_batches": {
                  Row: {
                    "cost_unit": number,"created_at": string,"created_by": string | null,"expiration_date": string | null,"id": string,"is_active": boolean | null,"product_id": string,"quantity_initial": number,"quantity_remaining": number,"sale_price": number,"source_movement_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "cost_unit": number,"created_at"?: string,"created_by"?: string | null,"expiration_date"?: string | null,"id"?: string,"is_active"?: never,"product_id": string,"quantity_initial": number,"quantity_remaining": number,"sale_price": number,"source_movement_id"?: string | null
                  }
                  Update: {
                    "cost_unit"?: number,"created_at"?: string,"created_by"?: string | null,"expiration_date"?: string | null,"id"?: string,"is_active"?: never,"product_id"?: string,"quantity_initial"?: number,"quantity_remaining"?: number,"sale_price"?: number,"source_movement_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "inventory_batches_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_batches_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_batches_source_movement_id_fkey"
      columns: ["source_movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movements"
      referencedColumns: ["id"]
    }
                  ]
                },"inventory_movement_batches": {
                  Row: {
                    "batch_id": string,"id": string,"movement_id": string,"quantity_consumed": number,"unit_cost": number
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"id"?: string,"movement_id": string,"quantity_consumed": number,"unit_cost": number
                  }
                  Update: {
                    "batch_id"?: string,"id"?: string,"movement_id"?: string,"quantity_consumed"?: number,"unit_cost"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "inventory_movement_batches_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "inventory_batches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movement_batches_movement_id_fkey"
      columns: ["movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movements"
      referencedColumns: ["id"]
    }
                  ]
                },"inventory_movements": {
                  Row: {
                    "actor_name": string | null,"actor_role": string | null,"beneficiary_employee_id": string | null,"created_at": string,"created_by": string | null,"id": string,"invoice_reference": string | null,"movement_type": string,"payment_type": string | null,"product_id": string,"quantity": number,"reason": string | null,"reference_invoice_id": string | null,"reference_sale_price": number | null,"reversed_movement_id": string | null,"session_id": string | null,"supplier_id": string | null,"unit_cost": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_name"?: string | null,"actor_role"?: string | null,"beneficiary_employee_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"invoice_reference"?: string | null,"movement_type": string,"payment_type"?: string | null,"product_id": string,"quantity": number,"reason"?: string | null,"reference_invoice_id"?: string | null,"reference_sale_price"?: number | null,"reversed_movement_id"?: string | null,"session_id"?: string | null,"supplier_id"?: string | null,"unit_cost"?: number | null
                  }
                  Update: {
                    "actor_name"?: string | null,"actor_role"?: string | null,"beneficiary_employee_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"invoice_reference"?: string | null,"movement_type"?: string,"payment_type"?: string | null,"product_id"?: string,"quantity"?: number,"reason"?: string | null,"reference_invoice_id"?: string | null,"reference_sale_price"?: number | null,"reversed_movement_id"?: string | null,"session_id"?: string | null,"supplier_id"?: string | null,"unit_cost"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "inventory_movements_beneficiary_employee_id_fkey"
      columns: ["beneficiary_employee_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movements_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movements_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movements_reference_invoice_id_fkey"
      columns: ["reference_invoice_id"]
isOneToOne: false
      referencedRelation: "supplier_invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movements_reversed_movement_id_fkey"
      columns: ["reversed_movement_id"]
isOneToOne: false
      referencedRelation: "inventory_movements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movements_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "cash_sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inventory_movements_supplier_id_fkey"
      columns: ["supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["id"]
    }
                  ]
                },"legal_document_versions": {
                  Row: {
                    "change_level": string,"change_summary": string,"content": string,"document_type": string,"id": string,"is_active": boolean,"published_at": string,"published_by": string | null,"version_code": string
                  }
                  ComputedFields: never
                  Insert: {
                    "change_level": string,"change_summary": string,"content": string,"document_type": string,"id"?: string,"is_active"?: boolean,"published_at"?: string,"published_by"?: string | null,"version_code": string
                  }
                  Update: {
                    "change_level"?: string,"change_summary"?: string,"content"?: string,"document_type"?: string,"id"?: string,"is_active"?: boolean,"published_at"?: string,"published_by"?: string | null,"version_code"?: string
                  }
                  Relationships: [
                    
                  ]
                },"notifications": {
                  Row: {
                    "audience": string,"created_at": string,"id": string,"is_read": boolean | null,"message": string,"metadata": Json | null,"store_id": string,"title": string,"type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "audience": string,"created_at"?: string,"id"?: string,"is_read"?: boolean | null,"message": string,"metadata"?: Json | null,"store_id": string,"title": string,"type": string
                  }
                  Update: {
                    "audience"?: string,"created_at"?: string,"id"?: string,"is_read"?: boolean | null,"message"?: string,"metadata"?: Json | null,"store_id"?: string,"title"?: string,"type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"payment_methods": {
                  Row: {
                    "allows_change": boolean | null,"code": string,"created_at": string | null,"id": string,"is_active": boolean | null,"name": string,"requires_reference": boolean | null,"sort_order": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "allows_change"?: boolean | null,"code": string,"created_at"?: string | null,"id"?: string,"is_active"?: boolean | null,"name": string,"requires_reference"?: boolean | null,"sort_order"?: number | null
                  }
                  Update: {
                    "allows_change"?: boolean | null,"code"?: string,"created_at"?: string | null,"id"?: string,"is_active"?: boolean | null,"name"?: string,"requires_reference"?: boolean | null,"sort_order"?: number | null
                  }
                  Relationships: [
                    
                  ]
                },"product_price_history": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"product_id": string,"purchase_price": number,"sale_price": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"product_id": string,"purchase_price": number,"sale_price": number
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"product_id"?: string,"purchase_price"?: number,"sale_price"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "product_price_history_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    }
                  ]
                },"products": {
                  Row: {
                    "brand": string | null,"category": string | null,"cost_price": number | null,"created_at": string,"current_stock": number | null,"id": string,"is_active": boolean,"is_weighable": boolean | null,"low_stock_alerted": boolean | null,"measurement_unit": string | null,"min_stock": number | null,"name": string,"plu": string | null,"price": number,"store_id": string,"supplier_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "brand"?: string | null,"category"?: string | null,"cost_price"?: number | null,"created_at"?: string,"current_stock"?: number | null,"id"?: string,"is_active"?: boolean,"is_weighable"?: boolean | null,"low_stock_alerted"?: boolean | null,"measurement_unit"?: string | null,"min_stock"?: number | null,"name": string,"plu"?: string | null,"price": number,"store_id": string,"supplier_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "brand"?: string | null,"category"?: string | null,"cost_price"?: number | null,"created_at"?: string,"current_stock"?: number | null,"id"?: string,"is_active"?: boolean,"is_weighable"?: boolean | null,"low_stock_alerted"?: boolean | null,"measurement_unit"?: string | null,"min_stock"?: number | null,"name"?: string,"plu"?: string | null,"price"?: number,"store_id"?: string,"supplier_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "products_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "products_supplier_id_fkey"
      columns: ["supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["id"]
    }
                  ]
                },"sale_item_batches": {
                  Row: {
                    "batch_id": string,"created_at": string,"id": string,"quantity_consumed": number,"sale_item_id": string,"unit_cost": number,"unit_price": number
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"created_at"?: string,"id"?: string,"quantity_consumed": number,"sale_item_id": string,"unit_cost": number,"unit_price": number
                  }
                  Update: {
                    "batch_id"?: string,"created_at"?: string,"id"?: string,"quantity_consumed"?: number,"sale_item_id"?: string,"unit_cost"?: number,"unit_price"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "sale_item_batches_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "inventory_batches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sale_item_batches_sale_item_id_fkey"
      columns: ["sale_item_id"]
isOneToOne: false
      referencedRelation: "sale_items"
      referencedColumns: ["id"]
    }
                  ]
                },"sale_items": {
                  Row: {
                    "created_at": string,"id": string,"product_id": string,"quantity": number,"refunded_quantity": number,"sale_id": string,"subtotal": number,"unit_cost": number | null,"unit_price": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"product_id": string,"quantity": number,"refunded_quantity"?: number,"sale_id": string,"subtotal": number,"unit_cost"?: number | null,"unit_price": number
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"product_id"?: string,"quantity"?: number,"refunded_quantity"?: number,"sale_id"?: string,"subtotal"?: number,"unit_cost"?: number | null,"unit_price"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "sale_items_product_id_fkey"
      columns: ["product_id"]
isOneToOne: false
      referencedRelation: "products"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sale_items_sale_id_fkey"
      columns: ["sale_id"]
isOneToOne: false
      referencedRelation: "sales"
      referencedColumns: ["id"]
    }
                  ]
                },"sales": {
                  Row: {
                    "actor_name": string | null,"actor_role": string | null,"amount_received": number | null,"beneficiary_employee_id": string | null,"change_given": number | null,"client_id": string | null,"created_at": string,"employee_id": string | null,"id": string,"idempotency_key": string | null,"is_voided": boolean | null,"local_id": string | null,"payment_method": string,"rounding_difference": number | null,"store_id": string,"sync_status": string | null,"ticket_number": number,"total": number,"void_reason": string | null,"void_session_id": string | null,"voided_at": string | null,"voided_by": string | null,"voided_by_name": string | null,"voided_by_role": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_name"?: string | null,"actor_role"?: string | null,"amount_received"?: number | null,"beneficiary_employee_id"?: string | null,"change_given"?: number | null,"client_id"?: string | null,"created_at"?: string,"employee_id"?: string | null,"id"?: string,"idempotency_key"?: string | null,"is_voided"?: boolean | null,"local_id"?: string | null,"payment_method": string,"rounding_difference"?: number | null,"store_id": string,"sync_status"?: string | null,"ticket_number": number,"total": number,"void_reason"?: string | null,"void_session_id"?: string | null,"voided_at"?: string | null,"voided_by"?: string | null,"voided_by_name"?: string | null,"voided_by_role"?: string | null
                  }
                  Update: {
                    "actor_name"?: string | null,"actor_role"?: string | null,"amount_received"?: number | null,"beneficiary_employee_id"?: string | null,"change_given"?: number | null,"client_id"?: string | null,"created_at"?: string,"employee_id"?: string | null,"id"?: string,"idempotency_key"?: string | null,"is_voided"?: boolean | null,"local_id"?: string | null,"payment_method"?: string,"rounding_difference"?: number | null,"store_id"?: string,"sync_status"?: string | null,"ticket_number"?: number,"total"?: number,"void_reason"?: string | null,"void_session_id"?: string | null,"voided_at"?: string | null,"voided_by"?: string | null,"voided_by_name"?: string | null,"voided_by_role"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "sales_beneficiary_employee_id_fkey"
      columns: ["beneficiary_employee_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_employee_id_fkey"
      columns: ["employee_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_void_session_id_fkey"
      columns: ["void_session_id"]
isOneToOne: false
      referencedRelation: "cash_sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "sales_voided_by_fkey"
      columns: ["voided_by"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    }
                  ]
                },"store_legal_acceptances": {
                  Row: {
                    "accepted_at": string,"accepted_by": string,"document_type": string,"id": string,"ip_address": string | null,"origin_channel": string,"store_id": string,"user_agent": string | null,"version_code": string,"version_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string,"accepted_by": string,"document_type": string,"id"?: string,"ip_address"?: string | null,"origin_channel": string,"store_id": string,"user_agent"?: string | null,"version_code": string,"version_id": string
                  }
                  Update: {
                    "accepted_at"?: string,"accepted_by"?: string,"document_type"?: string,"id"?: string,"ip_address"?: string | null,"origin_channel"?: string,"store_id"?: string,"user_agent"?: string | null,"version_code"?: string,"version_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "store_legal_acceptances_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "store_legal_acceptances_version_id_fkey"
      columns: ["version_id"]
isOneToOne: false
      referencedRelation: "legal_document_versions"
      referencedColumns: ["id"]
    }
                  ]
                },"store_account_change_logs": {
                  Row: {
                    "actor_id": string,"created_at": string,"id": string,"new_values": NonNullable<Json>,"old_values": NonNullable<Json>,"store_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"created_at"?: string,"id"?: string,"new_values": NonNullable<Json>,"old_values": NonNullable<Json>,"store_id": string
                  }
                  Update: {
                    "actor_id"?: string,"created_at"?: string,"id"?: string,"new_values"?: NonNullable<Json>,"old_values"?: NonNullable<Json>,"store_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "store_account_change_logs_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"stores": {
                  Row: {
                    "address": string | null,"created_at": string,"crypto_salt": string | null,"default_credit_limit": number,"id": string,"name": string,"nit": string | null,"phone": string | null,"slug": string,"subscription_plan": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address"?: string | null,"created_at"?: string,"crypto_salt"?: string | null,"default_credit_limit"?: number,"id"?: string,"name": string,"nit"?: string | null,"phone"?: string | null,"slug": string,"subscription_plan"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "address"?: string | null,"created_at"?: string,"crypto_salt"?: string | null,"default_credit_limit"?: number,"id"?: string,"name"?: string,"nit"?: string | null,"phone"?: string | null,"slug"?: string,"subscription_plan"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"supplier_invoices": {
                  Row: {
                    "amount_paid": number,"created_at": string,"due_date": string | null,"id": string,"invoice_number": string | null,"store_id": string,"supplier_id": string,"total_amount": number
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_paid"?: number,"created_at"?: string,"due_date"?: string | null,"id"?: string,"invoice_number"?: string | null,"store_id": string,"supplier_id": string,"total_amount": number
                  }
                  Update: {
                    "amount_paid"?: number,"created_at"?: string,"due_date"?: string | null,"id"?: string,"invoice_number"?: string | null,"store_id"?: string,"supplier_id"?: string,"total_amount"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "supplier_invoices_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_invoices_supplier_id_fkey"
      columns: ["supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["id"]
    }
                  ]
                },"supplier_payments": {
                  Row: {
                    "actor_id": string | null,"actor_name": string,"actor_role": string,"amount": number,"cash_movement_id": string | null,"created_at": string,"description": string | null,"id": string,"invoice_id": string,"origin_type": string,"payment_method": string,"store_id": string,"supplier_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"actor_name": string,"actor_role": string,"amount": number,"cash_movement_id"?: string | null,"created_at"?: string,"description"?: string | null,"id"?: string,"invoice_id": string,"origin_type": string,"payment_method": string,"store_id": string,"supplier_id": string
                  }
                  Update: {
                    "actor_id"?: string | null,"actor_name"?: string,"actor_role"?: string,"amount"?: number,"cash_movement_id"?: string | null,"created_at"?: string,"description"?: string | null,"id"?: string,"invoice_id"?: string,"origin_type"?: string,"payment_method"?: string,"store_id"?: string,"supplier_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "supplier_payments_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "employees"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_payments_cash_movement_id_fkey"
      columns: ["cash_movement_id"]
isOneToOne: false
      referencedRelation: "cash_movements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_payments_invoice_id_fkey"
      columns: ["invoice_id"]
isOneToOne: false
      referencedRelation: "supplier_invoices"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_payments_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "supplier_payments_supplier_id_fkey"
      columns: ["supplier_id"]
isOneToOne: false
      referencedRelation: "suppliers"
      referencedColumns: ["id"]
    }
                  ]
                },"suppliers": {
                  Row: {
                    "created_at": string | null,"delivery_day": number | null,"frequency_days": number,"id": string,"is_default": boolean,"lead_time_days": number,"name": string,"store_id": string,"updated_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string | null,"delivery_day"?: number | null,"frequency_days"?: number,"id"?: string,"is_default"?: boolean,"lead_time_days"?: number,"name": string,"store_id": string,"updated_at"?: string | null
                  }
                  Update: {
                    "created_at"?: string | null,"delivery_day"?: number | null,"frequency_days"?: number,"id"?: string,"is_default"?: boolean,"lead_time_days"?: number,"name"?: string,"store_id"?: string,"updated_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "suppliers_store_id_fkey"
      columns: ["store_id"]
isOneToOne: false
      referencedRelation: "stores"
      referencedColumns: ["id"]
    }
                  ]
                },"system_parameters": {
                  Row: {
                    "code": string,"name": string,"numeric_value": number | null,"policy_origin": string,"scope": string,"text_value": string | null,"unit": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"name": string,"numeric_value"?: number | null,"policy_origin": string,"scope"?: string,"text_value"?: string | null,"unit": string,"updated_at"?: string
                  }
                  Update: {
                    "code"?: string,"name"?: string,"numeric_value"?: number | null,"policy_origin"?: string,"scope"?: string,"text_value"?: string | null,"unit"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"transaction_types": {
                  Row: {
                    "code": string,"description": string,"id": string,"impact_cash": number | null,"impact_stock": number | null,"is_system": boolean | null
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"description": string,"id"?: string,"impact_cash"?: number | null,"impact_stock"?: number | null,"is_system"?: boolean | null
                  }
                  Update: {
                    "code"?: string,"description"?: string,"id"?: string,"impact_cash"?: number | null,"impact_stock"?: number | null,"is_system"?: boolean | null
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "client_transactions": {
                  Row: {
                    "amount": number | null,"client_id": string,"created_at": string | null,"description": string | null,"id": string,"sale_id": string | null,"transaction_type": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "client_ledger_client_id_fkey"
      columns: ["client_id"]
isOneToOne: false
      referencedRelation: "clients"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "_resolve_store_actor_name":
{ Args: { "p_actor_id": string,"p_store_id": string }; Returns: string
                           },
"abrir_caja":
{ Args: { "p_employee_id": string,"p_opening_balance": number,"p_store_id": string }; Returns: Json
                           },
"actualizar_pin_empleado":
{ Args: { "p_employee_id": string,"p_new_pin": string }; Returns: Json
                           },
"assert_employee_permission":
{ Args: { "p_permission_key": string,"p_store_id": string }; Returns: undefined
                           },
"assert_platform_owner":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"assert_store_access":
{ Args: { "p_store_id": string }; Returns: undefined
                           },
"assert_store_admin":
{ Args: { "p_store_id": string }; Returns: undefined
                           },
"buscar_producto_pos":
{ Args: { "p_include_zero_stock"?: boolean,"p_limit"?: number,"p_offset"?: number,"p_store_id": string,"p_term": string }; Returns: Json
                           },
"can_read_cash_movement":
{ Args: { "p_actor_id": string,"p_session_id": string }; Returns: boolean
                           },
"cerrar_caja":
{ Args: { "p_actual_balance"?: number,"p_declared_llave_bre"?: number,"p_declared_nequi"?: number,"p_employee_id"?: string,"p_session_id": string }; Returns: Json
                           },
"check_daily_pass_status":
{ Args: { "p_device_fingerprint"?: string,"p_employee_id": string }; Returns: Json
                           },
"check_my_pass_status":
{ Args: { "p_pass_id": string }; Returns: Json
                           },
"consume_stock_fifo":
{ Args: { "p_product_id": string,"p_quantity_needed": number }; Returns: {
              "batch_id": string,"cost_unit": number,"quantity_taken": number,"sale_price": number
            }[]
                           },
"crear_empleado":
{ Args: { "p_name": string,"p_permissions"?: Json,"p_pin": string,"p_store_id": string,"p_username": string }; Returns: Json
                           },
"get_active_cash_session":
{ Args: { "p_store_id": string }; Returns: Json
                           },
"get_client_ledger_summary":
{ Args: { "p_store_id": string }; Returns: Json
                           },
"get_current_store_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"get_daily_summary":
{ Args: { "p_date"?: string,"p_store_id": string }; Returns: Json
                           },
"get_employee_id_from_session":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"get_history_caja":
{ Args: { "p_end_date": string,"p_start_date": string,"p_store_id": string }; Returns: Json
                           },
"get_history_compras":
{ Args: { "p_end_date": string,"p_start_date": string,"p_store_id": string }; Returns: Json
                           },
"get_history_creditos":
{ Args: { "p_end_date"?: string,"p_start_date"?: string,"p_store_id": string }; Returns: {
              "amount": number,"client_id": string,"client_name": string,"created_at": string,"description": string,"employee_name": string,"id": string,"new_balance": number,"payment_method": string,"previous_balance": number,"transaction_type": string
            }[]
                           },
"get_history_ventas":
{ Args: { "p_employee_id"?: string,"p_end_date": string,"p_start_date": string,"p_store_id": string }; Returns: Json
                           },
"get_inventory_health":
{ Args: { "p_store_id": string }; Returns: Json
                           },
"get_inventory_kardex":
{ Args: { "p_actor_filter"?: string,"p_end_date"?: string,"p_limit"?: number,"p_movement_type"?: string,"p_offset"?: number,"p_product_id": string,"p_start_date"?: string }; Returns: Json
                           },
"get_sale_detail":
{ Args: { "p_sale_id": string }; Returns: Json
                           },
"get_smart_supply_report":
{ Args: { "p_coverage_days"?: number,"p_store_id": string,"p_supplier_id"?: string }; Returns: {
              "calculated_at": string,"current_stock": number,"days_remaining": number,"doi": number,"lead_time_days": number,"measurement_unit": string,"product_id": string,"product_name": string,"revenue_at_risk": number,"status": string,"suggested_qty": number,"suggestion": string,"supplier_id": string,"supplier_name": string,"velocity": number
            }[]
                           },
"get_stagnant_products":
{ Args: { "p_days_threshold"?: number,"p_store_id": string }; Returns: {
              "days_stagnant": number,"last_sale_date": string,"product_id": string,"product_name": string,"stock_value": number
            }[]
                           },
"get_top_products_by_units":
{ Args: { "p_end_date"?: string,"p_limit"?: number,"p_start_date"?: string,"p_store_id": string }; Returns: {
              "dias_rotacion": number,"product_id": string,"product_name": string,"stock_actual": number,"units_sold": number
            }[]
                           },
"is_authorized_employee":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_store_admin":
{ Args: { "p_store_id": string }; Returns: boolean
                           },
"procesar_venta":
{ Args: { "p_amount_received"?: number,"p_client_id"?: string,"p_employee_id": string,"p_items": Json,"p_local_id"?: string,"p_payment_method": string,"p_store_id": string,"p_total": number }; Returns: Json
                           },
"request_employee_access":
{ Args: { "p_device_fingerprint": string,"p_pin": string,"p_username": string }; Returns: Json
                           },
"resolve_actor_snapshot":
{ Args: { "p_store_id": string }; Returns: {
              "actor_id": string,"actor_name": string,"actor_role": string
            }[]
                           },
"rpc_aceptar_version_legal_tienda":
{ Args: { "p_origin_channel"?: string,"p_store_id": string,"p_version_ids": (string)[] }; Returns: Json
                           },
"rpc_actualizar_cliente":
{ Args: { "p_client_id": string,"p_credit_limit"?: number,"p_id_number": string,"p_name": string,"p_phone"?: string }; Returns: Json
                           },
"rpc_actualizar_cuenta_tienda":
{ Args: { "p_address"?: string,"p_nit"?: string,"p_owner_name": string,"p_phone"?: string,"p_store_id": string,"p_store_name": string }; Returns: Json
                           },
"rpc_actualizar_cupo_credito_global":
{ Args: { "p_default_credit_limit": number,"p_store_id": string }; Returns: Json
                           },
"rpc_actualizar_permisos_empleado":
{ Args: { "p_employee_id": string,"p_permissions": Json }; Returns: Json
                           },
"rpc_actualizar_precio_lote":
{ Args: { "p_batch_id": string,"p_cost_unit": number,"p_sale_price": number }; Returns: Json
                           },
"rpc_actualizar_producto_catalogo":
{ Args: { "p_brand"?: string,"p_category"?: string,"p_cost"?: number,"p_expected_name": string,"p_expected_old_cost"?: number,"p_expected_old_price": number,"p_min_stock"?: number,"p_name": string,"p_plu"?: string,"p_price": number,"p_product_id": string }; Returns: Json
                           },
"rpc_admin_get_clients":
{ Args: { "p_filter_debt"?: string,"p_limit"?: number,"p_offset"?: number,"p_order_by"?: string,"p_search_query"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_anular_venta":
{ Args: { "p_reason": string,"p_sale_id": string }; Returns: Json
                           },
"rpc_aplicar_inventariado_fisico":
{ Args: { "p_items": Json,"p_notes"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_asignar_proveedor_masivo":
{ Args: { "p_product_ids": (string)[],"p_store_id": string,"p_supplier_id": string }; Returns: Json
                           },
"rpc_buscar_ventas_para_reembolso":
{ Args: { "p_limit"?: number,"p_query"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_check_and_force_close_shifts":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"rpc_crear_cliente_fiado":
{ Args: { "p_credit_limit"?: number,"p_id_number": string,"p_name": string,"p_phone"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_crear_factura_proveedor":
{ Args: { "p_due_date"?: string,"p_invoice_number"?: string,"p_store_id": string,"p_supplier_id"?: string,"p_supplier_name"?: string,"p_total_amount"?: number }; Returns: Json
                           },
"rpc_eliminar_cliente":
{ Args: { "p_client_id": string }; Returns: Json
                           },
"rpc_force_sale":
{ Args: { "p_amount_received"?: number,"p_client_id": string,"p_items": Json,"p_justification": string,"p_payment_method": string,"p_store_id": string }; Returns: Json
                           },
"rpc_gestionar_dispositivo":
{ Args: { "p_action": string,"p_pass_id": string }; Returns: Json
                           },
"rpc_get_comprehensive_financial_report":
{ Args: { "p_employee_id"?: string,"p_end_date"?: string,"p_start_date"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_get_comprehensive_shift_report":
{ Args: { "p_session_id": string }; Returns: Json
                           },
"rpc_get_product_performance":
{ Args: { "p_end_date"?: string,"p_start_date"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_get_system_config":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"rpc_log_security_event":
{ Args: { "p_event_type": string,"p_metadata"?: Json,"p_store_id"?: string }; Returns: undefined
                           },
"rpc_marcar_auditoria_revisada":
{ Args: { "p_audit_id": string,"p_notes"?: string }; Returns: Json
                           },
"rpc_obtener_auditoria_evidence_hub":
{ Args: { "p_domain"?: string,"p_end_date"?: string,"p_event_type"?: string,"p_limit"?: number,"p_offset"?: number,"p_severity"?: string,"p_start_date"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_obtener_cuenta_tienda":
{ Args: { "p_store_id": string }; Returns: Json
                           },
"rpc_obtener_cuentas_por_pagar":
{ Args: { "p_limit"?: number,"p_offset"?: number,"p_status"?: string,"p_store_id": string,"p_supplier_id"?: string }; Returns: Json
                           },
"rpc_obtener_documentos_legales_vigentes":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"rpc_obtener_empleados":
{ Args: { "p_search"?: string,"p_status_filter"?: string,"p_store_id": string }; Returns: {
              "created_at": string,"id": string,"is_active": boolean,"name": string,"permissions": Json,"pin": string,"store_id": string,"updated_at": string,"username": string
            }[]
                           },
"rpc_obtener_estado_cuenta_cliente":
{ Args: { "p_client_id": string,"p_limit"?: number,"p_offset"?: number }; Returns: Json
                           },
"rpc_obtener_gastos_turno":
{ Args: { "p_session_id": string }; Returns: Json
                           },
"rpc_obtener_historial_caja_multicanal":
{ Args: { "p_end_date"?: string,"p_limit"?: number,"p_offset"?: number,"p_payment_method"?: string,"p_session_id"?: string,"p_start_date"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_obtener_lotes_activos_tienda":
{ Args: { "p_store_id": string }; Returns: Json
                           },
"rpc_obtener_mis_movimientos_turno":
{ Args: { "p_limit"?: number,"p_offset"?: number,"p_payment_method"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_obtener_proveedores_con_cxp":
{ Args: { "p_store_id": string }; Returns: Json
                           },
"rpc_obtener_turnos_forzados_pendientes":
{ Args: { "p_store_id": string }; Returns: Json
                           },
"rpc_pay_supplier_invoice":
{ Args: { "p_amount": number,"p_description"?: string,"p_invoice_id": string,"p_payment_method": string }; Returns: Json
                           },
"rpc_procesar_reembolso_item":
{ Args: { "p_is_merma"?: boolean,"p_original_channel": string,"p_quantity": number,"p_reason": string,"p_refund_channel": string,"p_sale_item_id": string }; Returns: Json
                           },
"rpc_procesar_venta_v3":
{ Args: { "p_amount_received": number,"p_beneficiary_employee_id"?: string,"p_client_id": string,"p_idempotency_key"?: string,"p_is_offline_sync"?: boolean,"p_items": Json,"p_local_id"?: string,"p_origin_session_id"?: string,"p_payment_method": string,"p_sold_by"?: string,"p_store_id": string }; Returns: Json
                           },
"rpc_publicar_version_legal":
{ Args: { "p_change_level": string,"p_change_summary": string,"p_content": string,"p_document_type": string,"p_version_code": string }; Returns: Json
                           },
"rpc_reconciliar_cierre_forzado":
{ Args: { "p_actual_balance"?: number,"p_employee_id"?: string,"p_notes"?: string,"p_session_id": string }; Returns: Json
                           },
"rpc_registrar_abono":
{ Args: { "p_amount": number,"p_client_id": string,"p_notes"?: string,"p_payment_method": string }; Returns: Json
                           },
"rpc_registrar_contra_movimiento":
{ Args: { "p_original_movement_id": string,"p_reason": string }; Returns: Json
                           },
"rpc_registrar_entrada":
{ Args: { "p_invoice_reference"?: string,"p_payment_type"?: string,"p_product_id": string,"p_purchase_price": number,"p_quantity": number,"p_reason"?: string,"p_reference_invoice_id"?: string,"p_sale_price": number,"p_supplier_id"?: string }; Returns: Json
                           },
"rpc_registrar_entrada_masiva":
{ Args: { "p_invoice_ref"?: string,"p_items": Json,"p_reason"?: string,"p_store_id": string,"p_supplier_id"?: string }; Returns: Json
                           },
"rpc_registrar_gasto_v2":
{ Args: { "p_amount": number,"p_category": string,"p_description": string,"p_payment_method": string,"p_session_id": string,"p_voucher_ref"?: string }; Returns: Json
                           },
"rpc_registrar_movimiento_inventario":
{ Args: { "p_invoice_reference"?: string,"p_movement_type": string,"p_payment_type"?: string,"p_product_id": string,"p_quantity": number,"p_reason"?: string,"p_supplier_id"?: string }; Returns: Json
                           },
"rpc_registrar_salida_logistica":
{ Args: { "p_batch_id"?: string,"p_direction"?: string,"p_movement_type": string,"p_product_id": string,"p_quantity": number,"p_reason": string,"p_supplier_id"?: string }; Returns: Json
                           },
"rpc_soft_delete_product":
{ Args: { "p_product_id": string }; Returns: Json
                           },
"rpc_verificar_estado_legal_tienda":
{ Args: { "p_store_id": string }; Returns: Json
                           },
"rpc_verificar_estado_sesion":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"rpc_verify_store_pin":
{ Args: { "p_pin": string,"p_store_id": string }; Returns: boolean
                           },
"slugify":
{ Args: { "": string }; Returns: string
                           },
"solicitar_pase_diario":
{ Args: { "p_device_fingerprint"?: string,"p_employee_id": string }; Returns: Json
                           },
"toggle_empleado_activo":
{ Args: { "p_employee_id": string,"p_new_status": boolean }; Returns: Json
                           },
"validar_pin_empleado":
{ Args: { "p_pin": string,"p_username": string }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
