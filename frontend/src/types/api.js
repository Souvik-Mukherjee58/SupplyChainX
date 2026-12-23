// Purpose: JSDoc shapes for API envelopes and entities used by hooks and pages.
// @ts-check

/**
 * @typedef {import('@supplychainx/shared/domain').UserRole} UserRole
 */

/** @typedef {Record<string, string[]>} PermissionsMap */

/**
 * @typedef {object} PaginationMeta
 * @property {number} [page]
 * @property {number} [limit]
 * @property {number} [total]
 * @property {number} [totalPages]
 */

/**
 * @template T
 * @typedef {object} ApiEnvelope
 * @property {boolean} success
 * @property {T} data
 * @property {{ code: string, message: string, details?: unknown } | null} error
 * @property {PaginationMeta} [meta]
 */

/**
 * @typedef {object} UserDto
 * @property {string} id
 * @property {string} [_id]
 * @property {string} orgId
 * @property {string} name
 * @property {string} email
 * @property {UserRole} role
 * @property {boolean} [isActive]
 * @property {string} [createdAt]
 */

/**
 * @typedef {object} OrgDto
 * @property {string} id
 * @property {string} name
 * @property {string} slug
 */

/**
 * @typedef {object} AuthSessionPayload
 * @property {string} accessToken
 * @property {UserDto} user
 * @property {OrgDto | null} organization
 * @property {PermissionsMap} permissions
 */

/**
 * @typedef {object} MePayload
 * @property {UserDto} user
 * @property {OrgDto | null} organization
 * @property {PermissionsMap} permissions
 */

/**
 * @typedef {object} InviteResponseDto
 * @property {{ id: string, email: string, role: UserRole, expiresAt: string }} invite
 * @property {string} [inviteToken]
 * @property {string} [invitePath]
 * @property {string} [inviteUrl] absolute link with the token in its fragment; share it with the invitee
 */

/**
 * @typedef {object} WarehouseDto
 * @property {string} _id
 * @property {string} code
 * @property {string} name
 * @property {{ city?: string, state?: string, country?: string, address?: string }} [location]
 * @property {number} capacityUnits
 */

/**
 * @typedef {object} SupplierDocumentDto
 * @property {string} [_id]
 * @property {string} name
 * @property {string} docType
 * @property {number} sizeBytes
 */

/**
 * @typedef {object} SupplierDto
 * @property {string} _id
 * @property {string} code
 * @property {string} name
 * @property {string} category
 * @property {{ name?: string, email?: string, phone?: string }} [contact]
 * @property {number} leadTimeDays
 * @property {number} totalDeliveries
 * @property {number} onTimeDeliveries
 * @property {SupplierDocumentDto[]} [documents]
 */

/**
 * @typedef {object} ProductDto
 * @property {string} _id
 * @property {string} sku
 * @property {string} name
 * @property {string} category
 * @property {string} unit
 * @property {number} unitCostPaise
 * @property {number} reorderPoint
 * @property {number} safetyStock
 * @property {string | null} [preferredSupplierId]
 */

/**
 * @typedef {object} InventoryBalanceDto
 * @property {string} _id
 * @property {ProductDto | null} [product]
 * @property {WarehouseDto | null} [warehouse]
 * @property {number} quantity
 * @property {number} avgCostPaise
 * @property {number} totalValuePaise
 * @property {boolean} isLowStock
 */

/**
 * @typedef {object} StockMovementDto
 * @property {string} _id
 * @property {string} createdAt
 * @property {string} type
 * @property {ProductDto | null} [productId]
 * @property {WarehouseDto | null} [warehouseId]
 * @property {number} quantityDelta
 * @property {number} totalCostPaise
 * @property {number} balanceAfter
 * @property {string} referenceType
 */

/**
 * @typedef {object} PoLineItemDto
 * @property {string} [_id] line id; absent on purchase orders created before lines had ids
 * @property {string} productId
 * @property {string} sku
 * @property {string} name
 * @property {number} orderedQty
 * @property {number} receivedQty
 * @property {number} unitCostPaise
 */

/**
 * @typedef {object} RequisitionDto
 * @property {string} _id
 * @property {string} reqNumber
 * @property {{ _id?: string, code?: string } | null} [warehouseId]
 * @property {{ _id?: string, code?: string, name?: string } | null} [supplierId]
 * @property {{ _id?: string, name?: string } | string | null} [requesterId]
 * @property {{ _id?: string } | string | null} [submittedBy] who submitted it; may not approve it
 * @property {number} totalAmountPaise
 * @property {string} status
 * @property {number} version
 */

/**
 * @typedef {object} PurchaseOrderDto
 * @property {string} _id
 * @property {string} poNumber
 * @property {{ _id?: string, name?: string } | null} [supplierId]
 * @property {{ _id?: string, code?: string } | null} [warehouseId]
 * @property {number} totalAmountPaise
 * @property {string} expectedDeliveryDate
 * @property {string} status
 * @property {number} version
 * @property {PoLineItemDto[]} items
 */

export {};
