import type { Router } from 'express';
import {
  accChartsRouter, accNotesCrud, accountCodeCorrectionsRouter, batchPostingsRouter, budgetParticularsCrud, budgetsCrud, targetAchievementsCrud, vouchersRouter,
} from './accounts/routes.js';
import { dashboardRouter } from './dashboard.js';
import { filesRouter } from './files.js';
import { accountClosesRouter, expireInfosCrud, immatureLtsRouter, writeOffsRouter } from './finance/closings.routes.js';
import { collectionsRouter, miscCrud, savingsInterestRouter, specialLoanRouter, specialSavingsRouter } from './finance/collections.routes.js';
import { correctionsRouter } from './finance/corrections.routes.js';
import { loansRouter } from './finance/loans.routes.js';
import { cumAisCrud, cumMisCrud, mfiInfoCrud, remittanceCrud, savingsAccountsRouter, trainingCrud, welfareCrud } from './finance/savings.routes.js';
import { categoryTransfersRouter, disbursementTransfersRouter, employeeTransfersRouter, memberTransfersRouter } from './finance/transfers.routes.js';
import { geoRouter, lookupsRouter } from './lookups.js';
import { categoriesCrud, groupsCrud, membersRouter, registersCrud, stocksCrud } from './members.js';
import { centersRouter, employeesRouter, officesRouter, workingAreaLogsCrud } from './offices.js';
import { platformRouter } from './platform.js';
import { processRouter } from './process/routes.js';
import { reportsRouter } from './reports/routes.js';
import { auditLogsRouter, auditTrailRouter, rolesRouter, securityRouter, usersRouter } from './security.js';
import { setupRouter } from './setup.js';
import { paymentLogsRouter, smsRouter } from './sms.js';

/** Mounts every module router on the authenticated API router. */
export function registerModules(api: Router): void {
  api.use('/platform', platformRouter);
  api.use('/dashboard', dashboardRouter);
  api.use('/lookups', lookupsRouter);
  api.use('/geo', geoRouter);
  api.use('/files', filesRouter);
  api.use(setupRouter);

  api.use('/offices', officesRouter);
  api.use('/centers', centersRouter);
  api.use('/employees', employeesRouter);
  api.use('/working-area-logs', workingAreaLogsCrud.router());

  api.use('/groups', groupsCrud.router());
  api.use('/member-categories', categoriesCrud.router());
  api.use('/passbook-stocks', stocksCrud.router());
  api.use('/passbook-registers', registersCrud.router());
  api.use('/members', membersRouter);

  api.use('/savings-accounts', savingsAccountsRouter);
  api.use('/cum-mis', cumMisCrud.router());
  api.use('/cum-ais', cumAisCrud.router());
  api.use('/mra/welfare-activities', welfareCrud.router());
  api.use('/mra/remittance-activities', remittanceCrud.router());
  api.use('/mra/training-summaries', trainingCrud.router());
  api.use('/mra/mfi-info', mfiInfoCrud.router());

  api.use('/loans', loansRouter);
  api.use('/collections', collectionsRouter);
  api.use('/special-loan-collections', specialLoanRouter);
  api.use('/special-savings-collections', specialSavingsRouter);
  api.use('/savings-interest-updates', savingsInterestRouter);
  api.use('/miscellaneous-entries', miscCrud.router());

  api.use('/corrections/account-codes', accountCodeCorrectionsRouter);
  api.use('/corrections', correctionsRouter);
  api.use('/write-offs', writeOffsRouter);
  api.use('/account-closes', accountClosesRouter);
  api.use('/immature-lts', immatureLtsRouter);
  api.use('/expire-infos', expireInfosCrud.router());

  api.use('/member-transfers', memberTransfersRouter);
  api.use('/employee-transfers', employeeTransfersRouter);
  api.use('/disbursement-transfers', disbursementTransfersRouter);
  api.use('/category-transfers', categoryTransfersRouter);

  api.use('/acc-charts', accChartsRouter);
  api.use('/acc-notes', accNotesCrud.router());
  api.use('/budget-particulars', budgetParticularsCrud.router());
  api.use('/budgets', budgetsCrud.router());
  api.use('/target-achievements', targetAchievementsCrud.router());
  api.use('/vouchers', vouchersRouter);
  api.use('/batch-postings', batchPostingsRouter);

  api.use('/process', processRouter);
  api.use('/reports', reportsRouter);

  api.use('/security', securityRouter);
  api.use('/roles', rolesRouter);
  api.use('/users', usersRouter);
  api.use('/audit-trail', auditTrailRouter);
  api.use('/audit-logs', auditLogsRouter);
  api.use('/sms', smsRouter);
  api.use('/payment-logs', paymentLogsRouter);
}
