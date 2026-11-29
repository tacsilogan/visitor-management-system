<?php
header("Content-Type: application/json; charset=utf-8");

require_once __DIR__ . "/db.php";
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/campus_map_service.php";
require_once __DIR__ . "/route_line_service.php";

require_permission_json("campus_map.view");

$campus = campus_map_load($conn);
$conn->close();
// Satellite pictures for the Campus map editor, with Esri's key: administrators only, and
// only once the key is set (DEPLOYMENT.md, ISATU_ESRI_API_KEY).
$campus["satellite"] = auth_role_can((string) $_SESSION["role"], "campus_map.edit") ? route_satellite() : null;

echo json_encode([
    "success" => true,
    "campus" => $campus,
]);
