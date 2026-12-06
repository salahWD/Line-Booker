// Owner management of operator (staff) accounts. Operators work at the company's one place of
// business: they are linked to its site, which is what the access checks use.
// Operators are for access and administrative actions only — customers never pick them.
import { transaction, isUniqueViolation } from '../config/db.js';
import * as userModel from '../models/user.model.js';
import * as access from './access.service.js';
import * as audit from './audit.service.js';
import { siteFor } from './site.service.js';
import { hashPassword } from './auth.service.js';
import { conflict, notFound } from '../utils/errors.js';

const duplicate = () => conflict('البريد الإلكتروني أو رقم الهاتف مستخدم لحساب آخر.');

async function operatorForOwner(user, operatorId) {
  const operator = await userModel.findById(Number(operatorId));
  if (!operator || operator.role !== 'branch_operator') throw notFound();
  access.assertOwnerOf(user, operator.businessId);
  return operator;
}

export async function listOperators(user) {
  return userModel.listOperators(user.businessId);
}

export async function createOperator(user, { name, email, phone, password }, ip) {
  access.assertOwnerOf(user, user.businessId);
  const site = await siteFor(user);
  const passwordHash = await hashPassword(password);
  try {
    return await transaction(async (tx) => {
      const operator = await userModel.create(
        { role: 'branch_operator', name, email: email ? email.toLowerCase() : null, phone: phone || null, passwordHash, businessId: user.businessId },
        tx,
      );
      await userModel.setOperatorBranches(operator.id, [site.id], tx);
      await audit.log(tx, { actor: user, action: 'operator.create', entityType: 'user', entityId: operator.id, after: { name, email, phone }, ip });
      return operator;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicate();
    throw err;
  }
}

export async function updateOperator(user, operatorId, { name, email, phone, isActive, password }, ip) {
  const operator = await operatorForOwner(user, operatorId);
  const site = await siteFor(user);
  const before = { name: operator.name, email: operator.email, phone: operator.phone, isActive: operator.isActive };
  const data = { name, email: email ? email.toLowerCase() : null, phone: phone || null, isActive };
  if (password) data.passwordHash = await hashPassword(password);
  try {
    return await transaction(async (tx) => {
      const updated = await userModel.update(operator.id, data, tx);
      await userModel.setOperatorBranches(operator.id, [site.id], tx);
      await audit.log(tx, {
        actor: user,
        action: 'operator.update',
        entityType: 'user',
        entityId: operator.id,
        before,
        after: { name, email, phone, isActive, passwordChanged: Boolean(password) },
        ip,
      });
      return updated;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicate();
    throw err;
  }
}

export async function getOperator(user, operatorId) {
  return operatorForOwner(user, operatorId);
}
