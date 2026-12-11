import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { pantauInsetSistem } from './lib/layanan-tugas';

// Inset status bar dipasang SEBELUM render agar halaman tanpa header tidak
// sempat tergambar di balik jam dan ikon sinyal.
pantauInsetSistem();

createRoot(document.getElementById('root')!).render(<App />);
