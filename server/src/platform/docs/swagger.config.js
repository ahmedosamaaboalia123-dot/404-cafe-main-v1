/**
 * AUD-S10: OpenAPI / Swagger 3.0 Specification for Audit & Observability Ledger
 * Formal documentation of all audit endpoints, query parameters, schemas, and resilience patterns.
 */

export const auditSwaggerSpec = Object.freeze({
  openapi: '3.0.3',
  info: {
    title: '404 Coffee ERP - Audit Ledger & Observability API',
    version: '2.0.0',
    description: 'سجل الأحداث والطلبات والرقابة التراكمية السيادية لنظام 404 Café ERP',
    contact: {
      name: '404 Architecture Team'
    }
  },
  servers: [
    {
      url: '/api/v1',
      description: 'نقطة نهاية واجهة برمجة التطبيقات الأساسية (V1)'
    }
  ],
  tags: [
    {
      name: 'Audit Ledger',
      description: 'سجل الرقابة والتتبع اللحظي والتصدير التدفقي'
    }
  ],
  paths: {
    '/audit/events': {
      get: {
        tags: ['Audit Ledger'],
        summary: 'استعراض سجل الأحداث والعمليات الإدارية متعدد الأبعاد',
        security: [{ BearerAuth: ['audit.read'] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', enum: [10, 25, 50, 100], default: 10 } },
          { name: 'module', in: 'query', schema: { type: 'string' } },
          { name: 'eventType', in: 'query', schema: { type: 'string' } },
          { name: 'actorId', in: 'query', schema: { type: 'string' } },
          { name: 'result', in: 'query', schema: { type: 'string', enum: ['SUCCESS', 'FAILED', 'DENIED'] } },
          { name: 'severity', in: 'query', schema: { type: 'string', enum: ['INFO', 'WARNING', 'CRITICAL'] } },
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'tab', in: 'query', schema: { type: 'string', enum: ['events', 'orders'], default: 'events' } }
        ],
        responses: {
          '200': {
            description: 'قائمة الأحداث مع ملخص الإحصائيات ومعلومات التصفح',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuditScreenResponse' }
              }
            }
          },
          '401': { description: 'غير مصرح - يلزم تسجيل الدخول' },
          '403': { description: 'ممنوع - يفتقر لصلاحية audit.read' }
        }
      }
    },
    '/audit/orders': {
      get: {
        tags: ['Audit Ledger'],
        summary: 'استعراض مخصص لسجل دورة حياة الطلبات والمبيعات (مسار معزول فائق الأداء)',
        security: [{ BearerAuth: ['audit.read'] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', enum: [10, 25, 50, 100], default: 10 } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'from', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'to', in: 'query', schema: { type: 'string', format: 'date-time' } }
        ],
        responses: {
          '200': {
            description: 'سجل حركات الطلبات',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuditScreenResponse' }
              }
            }
          }
        }
      }
    },
    '/audit-events/{id}': {
      get: {
        tags: ['Audit Ledger'],
        summary: 'عرض التفاصيل العميقة لحدث رقابي محدد ومقارنة الفروقات (Diff)',
        security: [{ BearerAuth: ['audit.read'] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } }
        ],
        responses: {
          '200': {
            description: 'التفاصيل الكاملة للحدث',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AuditEvent' }
              }
            }
          },
          '404': { description: 'الحدث غير موجود' }
        }
      }
    },
    '/audit-events/export-csv': {
      get: {
        tags: ['Audit Ledger'],
        summary: 'تصدير تدفقي مباشر لسجل الرقابة بتنسيق CSV متوافق مع Excel (UTF-8 BOM)',
        security: [{ BearerAuth: ['audit.export'] }],
        responses: {
          '200': {
            description: 'ملف CSV مباشر عبر تدفق البيانات',
            content: {
              'text/csv': {
                schema: { type: 'string', format: 'binary' }
              }
            }
          }
        }
      }
    },
    '/audit/health': {
      get: {
        tags: ['Audit Ledger'],
        summary: 'فحص جاهزية وقاطع دائرة موديول الرقابة التراكمية (Probe)',
        responses: {
          '200': {
            description: 'حالة الموديول التشغيلية وقاطع الدائرة',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    status: { type: 'string', example: 'HEALTHY' },
                    module: { type: 'string', example: 'AUDIT_LEDGER' },
                    ledgerReady: { type: 'boolean', example: true },
                    totalIndexedEvents: { type: 'integer', example: 15420 }
                  }
                }
              }
            }
          }
        }
      }
    }
  },
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT'
      }
    },
    schemas: {
      AuditEvent: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          eventNo: { type: 'integer' },
          module: { type: 'string', example: 'ORDERS' },
          eventType: { type: 'string', example: 'ORDER_CREATED' },
          action: { type: 'string', example: 'إنشاء وفتح طلب جديد' },
          actor: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              type: { type: 'string', enum: ['EMPLOYEE', 'CUSTOMER', 'SYSTEM'] }
            }
          },
          result: { type: 'string', enum: ['SUCCESS', 'FAILED', 'DENIED'] },
          severity: { type: 'string', enum: ['INFO', 'WARNING', 'CRITICAL'] },
          occurredAt: { type: 'string', format: 'date-time' },
          metadataSafe: { type: 'object' },
          changesSafe: { type: 'object' }
        }
      },
      AuditScreenResponse: {
        type: 'object',
        properties: {
          summary: {
            type: 'object',
            properties: {
              total: { type: 'integer' },
              success: { type: 'integer' },
              failed: { type: 'integer' },
              denied: { type: 'integer' },
              warning: { type: 'integer' },
              critical: { type: 'integer' }
            }
          },
          items: {
            type: 'array',
            items: { $ref: '#/components/schemas/AuditEvent' }
          },
          pageMeta: {
            type: 'object',
            properties: {
              page: { type: 'integer' },
              limit: { type: 'integer' },
              totalItems: { type: 'integer' },
              totalPages: { type: 'integer' },
              hasNext: { type: 'boolean' },
              hasPrev: { type: 'boolean' }
            }
          }
        }
      }
    }
  }
});

export default auditSwaggerSpec;
