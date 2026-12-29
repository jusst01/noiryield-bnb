import { SiteNavbar } from '@/components/landing/SiteNavbar';
import { HeroSection } from '@/components/landing/HeroSection';
import { VaultDirectorySection } from '@/components/landing/VaultDirectorySection';
import { ProblemSection } from '@/components/landing/ProblemSection';
import { HowItWorksInteractive } from '@/components/landing/HowItWorksInteractive';
import { ImpactSection } from '@/components/landing/ImpactSection';
import { CompetitiveMatrixSection } from '@/components/landing/CompetitiveMatrixSection';
import { ProofAndTrustSection } from '@/components/landing/ProofAndTrustSection';
import { RoadmapAndFooter } from '@/components/landing/RoadmapAndFooter';

export default function Overview() {
  return (
    <div className="editorial">
      <SiteNavbar />
      <main>
        <HeroSection />
        <VaultDirectorySection />
        <ProblemSection />
        <HowItWorksInteractive />
        <ImpactSection />
        <CompetitiveMatrixSection />
        <ProofAndTrustSection />
        <RoadmapAndFooter />
      </main>
    </div>
  );
}
