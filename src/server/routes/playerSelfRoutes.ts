import { Router } from 'express';
import playerSelfCoreRoutes from './playerSelfCoreRoutes.ts';
import goMafiaRoutes from './goMafiaRoutes.ts';
import playerEventCalendarRoutes from './playerEventCalendarRoutes.ts';
import playerEveningSlotRoutes from './playerEveningSlotRoutes.ts';
import playerProfileIntegrityRoutes from './playerProfileIntegrityRoutes.ts';
import playerProfilePrivacyRoutes from './playerProfilePrivacyRoutes.ts';
import premiumPlayerProfileRoutes from './premiumPlayerProfileRoutes.ts';
import playerNotificationPreferenceRoutes from './playerNotificationPreferenceRoutes.ts';
import playerLfgRoutes from './playerLfgRoutes.ts';

const router = Router();
router.use(playerSelfCoreRoutes);
router.use(goMafiaRoutes);
router.use(playerEventCalendarRoutes);
router.use(playerEveningSlotRoutes);
router.use(playerProfileIntegrityRoutes);
router.use(playerProfilePrivacyRoutes);
router.use(premiumPlayerProfileRoutes);
router.use(playerNotificationPreferenceRoutes);
router.use(playerLfgRoutes);

export default router;