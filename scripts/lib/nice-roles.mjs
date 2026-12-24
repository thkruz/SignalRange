/** Task codes per NICE work role, shared by the coverage report and the curriculum matrix. */
export function tasksByRole(catalog) {
  return Object.keys(catalog.roles).map((role) => ({
    role,
    tasks: catalog.codes.filter((code) => code.startsWith('T') && catalog.components[code].roles.includes(role)),
  }));
}
