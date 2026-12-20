import {SiteNavbar} from '@/components/landing/SiteNavbar';
import {WhitepaperView} from '@/components/docs/WhitepaperView';
export const metadata={title:'Protocol whitepaper | NoirYield',description:'Note ownership, proof signals, Venus settlement and independent verification.'};
export default function Docs(){return <div className="editorial"><SiteNavbar/><WhitepaperView/></div>}
