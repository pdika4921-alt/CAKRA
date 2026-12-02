<?php
/** Public site data. */
declare(strict_types=1);

route('GET', '/public/sites', function (): void {
    $rows = all(
        'SELECT id, company_id, code, name, address, timezone, lat, lng, geofence_radius_m, is_active
         FROM sites WHERE is_active = 1 ORDER BY id'
    );
    foreach ($rows as &$row) {
        $row['id'] = (int) $row['id'];
        $row['company_id'] = (int) $row['company_id'];
        $row['lat'] = (float) $row['lat'];
        $row['lng'] = (float) $row['lng'];
    }
    unset($row);

    // Halaman login/registrasi membutuhkan daftar perusahaan untuk memilih site.
    $companies = all('SELECT id, code, name FROM companies ORDER BY name');
    foreach ($companies as &$company) {
        $company['id'] = (int) $company['id'];
    }
    unset($company);

    json_out(['sites' => $rows, 'companies' => $companies]);
});
