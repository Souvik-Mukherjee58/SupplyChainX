// Purpose: JSDoc request types inferred from Zod schemas so controllers and services share input shapes.
// @ts-check

/** @typedef {import('zod').infer<typeof import('../modules/auth/schema.js').registerSchema>} RegisterInput */
/** @typedef {import('zod').infer<typeof import('../modules/auth/schema.js').loginSchema>} LoginInput */
/** @typedef {import('zod').infer<typeof import('../modules/auth/schema.js').acceptInviteSchema>} AcceptInviteInput */
/** @typedef {import('zod').infer<typeof import('../modules/rbac/schema.js').inviteUserSchema>} InviteUserInput */
/** @typedef {import('zod').infer<typeof import('../modules/warehouses/schema.js').createWarehouseSchema>} CreateWarehouseInput */
/** @typedef {import('zod').infer<typeof import('../modules/warehouses/schema.js').updateWarehouseSchema>} UpdateWarehouseInput */
/** @typedef {import('zod').infer<typeof import('../modules/suppliers/schema.js').createSupplierSchema>} CreateSupplierInput */
/** @typedef {import('zod').infer<typeof import('../modules/suppliers/schema.js').updateSupplierSchema>} UpdateSupplierInput */
/** @typedef {import('zod').infer<typeof import('../modules/suppliers/schema.js').listSuppliersQuerySchema>} ListSuppliersQuery */
/** @typedef {import('zod').infer<typeof import('../modules/products/schema.js').createProductSchema>} CreateProductInput */
/** @typedef {import('zod').infer<typeof import('../modules/products/schema.js').updateProductSchema>} UpdateProductInput */
/** @typedef {import('zod').infer<typeof import('../modules/products/schema.js').listProductsQuerySchema>} ListProductsQuery */
/** @typedef {import('zod').infer<typeof import('../modules/inventory/schema.js').createMovementSchema>} CreateMovementInput */
/** @typedef {import('zod').infer<typeof import('../modules/inventory/schema.js').listBalancesQuerySchema>} ListBalancesQuery */
/** @typedef {import('zod').infer<typeof import('../modules/inventory/schema.js').listMovementsQuerySchema>} ListMovementsQuery */
/** @typedef {import('zod').infer<typeof import('../modules/procurement/schema.js').createRequisitionSchema>} CreateRequisitionInput */
/** @typedef {import('zod').infer<typeof import('../modules/procurement/schema.js').versionedActionSchema>} VersionedActionInput */
/** @typedef {import('zod').infer<typeof import('../modules/procurement/schema.js').rejectRequisitionSchema>} RejectRequisitionInput */
/** @typedef {import('zod').infer<typeof import('../modules/procurement/schema.js').convertToPoSchema>} ConvertToPoInput */
/** @typedef {import('zod').infer<typeof import('../modules/procurement/schema.js').receiveGoodsSchema>} ReceiveGoodsInput */
/** @typedef {import('zod').infer<typeof import('../modules/procurement/schema.js').listRequisitionsQuerySchema>} ListRequisitionsQuery */
/** @typedef {import('zod').infer<typeof import('../modules/procurement/schema.js').listPurchaseOrdersQuerySchema>} ListPurchaseOrdersQuery */
/** @typedef {import('zod').infer<typeof import('../modules/forecast/schema.js').demandForecastSchema>} DemandForecastInput */
/** @typedef {import('zod').infer<typeof import('../modules/shipments/schema.js').createShipmentSchema>} CreateShipmentInput */
/** @typedef {import('zod').infer<typeof import('../modules/shipments/schema.js').updateShipmentSchema>} UpdateShipmentInput */
/** @typedef {import('zod').infer<typeof import('../modules/shipments/schema.js').trackShipmentSchema>} TrackShipmentInput */
/** @typedef {import('zod').infer<typeof import('../modules/shipments/schema.js').predictDelayBodySchema>} PredictDelayInput */
/** @typedef {import('zod').infer<typeof import('../modules/shipments/schema.js').listShipmentsQuerySchema>} ListShipmentsQuery */
/** @typedef {import('zod').infer<typeof import('../modules/anomalies/schema.js').listAnomaliesQuerySchema>} ListAnomaliesQuery */
/** @typedef {import('zod').infer<typeof import('../modules/anomalies/schema.js').acknowledgeAnomalySchema>} AcknowledgeAnomalyInput */
/** @typedef {import('zod').infer<typeof import('../modules/anomalies/schema.js').listPredictionsQuerySchema>} ListPredictionsQuery */
/** @typedef {import('zod').infer<typeof import('../modules/analytics/schema.js').analyticsFilterQuerySchema>} AnalyticsFilterQuery */
/** @typedef {import('zod').infer<typeof import('../modules/dashboard/schema.js').dashboardSummaryQuerySchema>} DashboardSummaryQuery */
/** @typedef {import('zod').infer<typeof import('../modules/audit/schema.js').listAuditQuerySchema>} ListAuditQuery */
/** @typedef {import('zod').infer<typeof import('../modules/notifications/schema.js').listNotificationsQuerySchema>} ListNotificationsQuery */
/** @typedef {import('zod').infer<typeof import('../modules/dlq/schema.js').listDlqQuerySchema>} ListDlqQuery */

export {};
