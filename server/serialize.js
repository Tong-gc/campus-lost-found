'use strict';

const { parseJSON } = require('./util');

/** 统一输出结构，避免各接口字段不一致 */
function shapeItem(row, viewer) {
  if (!row) return null;
  const isOwner = viewer && viewer.id === row.user_id;
  const isAdmin = viewer && viewer.role === 'admin';
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    description: row.description || '',
    category: row.category_id
      ? { id: row.category_id, name: row.category_name || '', icon: row.category_icon || '' }
      : null,
    location: row.location || '',
    eventTime: row.event_time || '',
    contact: isOwner || isAdmin ? row.contact || '' : '',
    images: parseJSON(row.images, []),
    tags: parseJSON(row.ai_tags, []),
    aiCategory: row.ai_category || '',
    status: row.status,
    reviewNote: isOwner || isAdmin ? row.review_note || '' : '',
    views: row.views || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publisher: {
      id: row.user_id,
      name: row.publisher_name || '匿名同学',
      role: row.publisher_role || 'student',
    },
    claimCount: row.claim_count || 0,
    approvedClaim: Boolean(row.approved_claim),
    myClaimStatus: row.my_claim_status || null,
    isOwner,
  };
}

const ITEM_SELECT = `
  SELECT i.*, c.name AS category_name, c.icon AS category_icon,
         u.name AS publisher_name, u.role AS publisher_role,
         (SELECT COUNT(*) FROM claims cl WHERE cl.item_id = i.id AND cl.status IN ('pending','approved')) AS claim_count,
         (SELECT COUNT(*) FROM claims cl WHERE cl.item_id = i.id AND cl.status = 'approved') AS approved_claim
  FROM items i
  LEFT JOIN categories c ON c.id = i.category_id
  LEFT JOIN users u ON u.id = i.user_id
`;

module.exports = { shapeItem, ITEM_SELECT };
