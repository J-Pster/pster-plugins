// archunit-rule.java: layered architecture rule with a frozen store, so existing violations are baselined and only new ones fail.
// Place in src/test/java/{{BASE_PACKAGE_PATH}}/ArchitectureTest.java. Requires com.tngtech.archunit:archunit-junit5.
// Verify the API names against the ArchUnit user guide for your version before shipping (unverified until then).
//
// archunit.properties (src/test/resources/archunit.properties), the frozen store:
//   freeze.store.default.path=archunit_store
//   freeze.store.default.allowStoreCreation=false     # CI must NEVER create a store: a missing store would freeze everything
//   freeze.refreeze=false
// Create the store once on a developer machine with allowStoreCreation=true, commit archunit_store/, then set it back to false.
// The store only shrinks: a fixed violation drops out; a new violation fails. Review every diff of archunit_store/.
package {{BASE_PACKAGE}};

import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;
import com.tngtech.archunit.library.freeze.FreezingArchRule;

import static com.tngtech.archunit.library.Architectures.layeredArchitecture;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

@AnalyzeClasses(packages = "{{BASE_PACKAGE}}", importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureTest {

    // Layers: a layer may be accessed only from the layers listed. The `because` text is printed on failure: write the fix there.
    @ArchTest
    static final ArchRule layers = FreezingArchRule.freeze(
            layeredArchitecture().consideringAllDependencies()
                    .layer("Web").definedBy("..web..")
                    .layer("Service").definedBy("..service..")
                    .layer("Persistence").definedBy("..persistence..")
                    .whereLayer("Web").mayNotBeAccessedByAnyLayer()
                    .whereLayer("Service").mayOnlyBeAccessedByLayers("Web")
                    .whereLayer("Persistence").mayOnlyBeAccessedByLayers("Service")
                    .because("Controllers call services, services call repositories; go through the service layer"));

    // A boundary rule on its own: the domain must not depend on framework code.
    @ArchTest
    static final ArchRule domainIsFrameworkFree = FreezingArchRule.freeze(
            noClasses().that().resideInAPackage("..domain..")
                    .should().dependOnClassesThat().resideInAnyPackage("org.springframework..", "javax.persistence..")
                    .because("Domain code stays plain: keep framework annotations in the adapter layer"));
}
