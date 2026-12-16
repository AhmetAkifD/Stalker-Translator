import { HashRouter as Router, Routes, Route } from 'react-router-dom';
import Home from './pages/Home';
import Translator from './pages/Translator';
import DeasciifierReview from './pages/DeasciifierReview';
import DarkMessiahTranslator from './pages/darkmessiah/DarkMessiahTranslator';
import MetalGearTranslator from './pages/mg/MetalGearTranslator';
import MetalGearSolidTranslator from './pages/mgs1/MetalGearSolidTranslator';
import PeaceWalkerTranslator from './pages/mgspw/PeaceWalkerTranslator';
import GothicTranslator from './pages/gothic/GothicTranslator';

function App() {
  return (
    <Router>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/translator" element={<Translator />} />
        <Route path="/glossary" element={<Translator initialMode="glossary" />} />
        <Route path="/deasciifier" element={<DeasciifierReview />} />
        <Route path="/darkmessiah" element={<DarkMessiahTranslator />} />
        <Route path="/metalgear" element={<MetalGearTranslator />} />
        <Route path="/metalgearsolid" element={<MetalGearSolidTranslator />} />
        <Route path="/peacewalker" element={<PeaceWalkerTranslator />} />
        <Route path="/gothic" element={<GothicTranslator />} />
      </Routes>
    </Router>
  );
}

export default App;
