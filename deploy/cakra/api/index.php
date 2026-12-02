<?php
/**
 * Cakra Guard - single PHP entrypoint for all /api requests.
 * The web server rewrites every /cakra/api/* request to this file.
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

// Keep route files isolated from direct web access: index.php defines this flag.
define('CAKRA_ROUTE_INCLUDED', true);

foreach (glob(__DIR__ . '/routes/*.php') ?: [] as $file) {
    require $file;
}

ensure_installed();
dispatch();
