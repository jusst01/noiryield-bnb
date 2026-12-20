import { SiteNavbar } from '@/components/landing/SiteNavbar';
import { HeroSection } from '@/components/landing/HeroSection';
import { ProblemSection } from '@/components/landing/ProblemSection';
import { HowItWorksInteractive } from '@/components/landing/HowItWorksInteractive';

export default function Overview() {
  return <div className="editorial"><SiteNavbar /><main><HeroSection /><ProblemSection /><HowItWorksInteractive />
    {/* BNB-2612-008: sections 4–9, including comparison. */}
  </main></div>;
}