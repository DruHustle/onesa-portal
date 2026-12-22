import type {Metadata} from 'next';
import {PortalOverview} from '@/features/account/portal-overview';

export const metadata: Metadata = {
  title: 'Onesa Company Portal',
};

export default function CompanyPortalOverview() {
  return <PortalOverview managed={process.env.ONESA_IDENTITY_PORTAL_LOGIN === 'managed'}/>;
}
