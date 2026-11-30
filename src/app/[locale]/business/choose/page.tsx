import ChooseBusinessScreen from '@/components/business/ChooseBusinessScreen';

// First-sign-in "Choose a business" (multi-business, Option B). Reached only
// from SignInForm when the account has 2+ usable businesses and no usable
// remembered choice; outside the (app) shell, like the sign-in card.
export default function ChooseBusinessPage() {
  return <ChooseBusinessScreen />;
}
